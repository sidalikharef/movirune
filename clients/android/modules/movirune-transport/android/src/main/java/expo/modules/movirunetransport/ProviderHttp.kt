// SPDX-License-Identifier: GPL-3.0-or-later
package expo.modules.movirunetransport

import okhttp3.Authenticator
import okhttp3.ConnectionPool
import okhttp3.CookieJar
import okhttp3.Dns
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.InterruptedIOException
import java.net.ConnectException
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.net.NoRouteToHostException
import java.net.Proxy
import java.net.SocketException
import java.net.UnknownHostException
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.security.cert.CertificateException
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLException

/**
 * Declarative provider JSON uses Android's native certificate trust stack via
 * the existing Media3 OkHttp dependency. It does not require starting the
 * Rust playback engine, loading its JNI verifier, or opening any media.
 *
 * Keep the original public HTTPS boundary: DNS pinning, no proxies, redirects,
 * cookies, credentials or cross-origin requests, and bounded response bytes.
 * Only stable failure codes cross the bridge (never a URL or an exception).
 */
internal object ProviderHttp {
  private const val LIMIT = 512 * 1024
  private val host = Regex("(?i)^([a-z0-9][a-z0-9-]{0,62}\\.)+[a-z]{2,24}$")
  private class Rejected(val code: String) : IOException(code)

  fun target(raw: String): HttpUrl {
    if (raw.length > 16384 || !raw.startsWith("https://", ignoreCase = true)) throw Rejected("provider_address")
    val parsed = raw.toHttpUrlOrNull() ?: throw Rejected("provider_address")
    if (
        raw.any { it.isWhitespace() || it.isISOControl() || it == '\\' || it == '#' } ||
        raw.substringAfter("://").substringBefore('/').substringBefore('?').contains('@') ||
        parsed.scheme != "https" || parsed.port != 443 || !host.matches(parsed.host) ||
        parsed.host.endsWith(".local") || parsed.host.endsWith(".internal") ||
        parsed.host.endsWith(".localhost") || parsed.username.isNotEmpty() ||
        parsed.password.isNotEmpty() || parsed.fragment != null) {
      throw Rejected("provider_address")
    }
    return parsed
  }

  fun publicAddress(address: InetAddress): Boolean {
    val b = address.address.map { it.toInt() and 255 }
    if (address is Inet4Address) {
      val a = b[0]; val n = b[1]; val t = b[2]
      return !(a == 0 || a == 10 || a == 127 || a >= 224 ||
        (a == 100 && n in 64..127) || (a == 169 && n == 254) ||
        (a == 172 && n in 16..31) || (a == 192 && n in listOf(0, 168)) ||
        (a == 192 && n == 88 && t == 99) ||
        (a == 198 && n in 18..19) || (a == 198 && n == 51 && t == 100) ||
        (a == 203 && n == 0 && t == 113))
    }
    if (address is Inet6Address) {
      val first = b[0] * 256 + b[1]
      val second = b[2] * 256 + b[3]
      return first in 0x2000..0x3fff && first != 0x2002 && first != 0x3fff &&
        !(first == 0x2001 && (second in 0..0x01ff || second == 0x0db8))
    }
    return false
  }

  fun checkedAddresses(addresses: List<InetAddress>): List<InetAddress> {
    if (addresses.isEmpty() || addresses.size > 32 || addresses.any { !publicAddress(it) }) {
      throw Rejected("provider_address")
    }
    // Prefer IPv4 on older TV firmware while retaining validated public IPv6.
    // Never re-resolve a hostname after approving its addresses.
    return addresses.distinct().sortedBy { if (it is Inet4Address) 0 else 1 }
  }

  fun status(code: Int): String = when (code) {
    in 300..399 -> "provider_redirect"
    401, 403 -> "provider_denied"
    404, 410 -> "provider_not_found"
    429 -> "provider_rate_limited"
    in 500..599 -> "provider_server_error"
    else -> "provider_http_error"
  }

  fun failure(error: Throwable): String {
    val chain = generateSequence(error) { cause -> cause.cause?.takeUnless { it === cause } }.take(16).toList()
    return when {
      chain.any { it is Rejected } -> (chain.first { it is Rejected } as Rejected).code
      chain.any { it is SSLException || it is CertificateException } -> "provider_tls"
      chain.any { it is UnknownHostException } -> "provider_address"
      chain.any { it is InterruptedIOException } -> "provider_timeout"
      chain.any { it is ConnectException || it is NoRouteToHostException || it is SocketException } -> "provider_socket"
      else -> "provider_connection"
    }
  }

  fun readBounded(input: InputStream, contentLength: Long): String {
    if (contentLength > LIMIT) throw Rejected("provider_too_large")
    val output = ByteArrayOutputStream()
    val buffer = ByteArray(8192)
    while (true) {
      // Read at most one byte beyond the cap, even without Content-Length.
      val count = input.read(buffer, 0, minOf(buffer.size, LIMIT + 1 - output.size()))
      if (count < 0) break
      if (count == 0) throw Rejected("provider_response")
      output.write(buffer, 0, count)
      if (output.size() > LIMIT) throw Rejected("provider_too_large")
    }
    return try {
      Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
        .onUnmappableCharacter(CodingErrorAction.REPORT)
        .decode(ByteBuffer.wrap(output.toByteArray())).toString()
    } catch (_: java.nio.charset.CharacterCodingException) {
      throw Rejected("provider_response")
    }
  }

  fun fetch(raw: String): String {
    val url = try { target(raw) } catch (_: Exception) { return "error:provider_address" }
    val addresses = try { checkedAddresses(Dns.SYSTEM.lookup(url.host)) }
    catch (_: Exception) { return "error:provider_address" }
    val client = try {
      OkHttpClient.Builder()
        .proxy(Proxy.NO_PROXY)
        .cookieJar(CookieJar.NO_COOKIES)
        .authenticator(Authenticator.NONE)
        .proxyAuthenticator(Authenticator.NONE)
        .followRedirects(false)
        .followSslRedirects(false)
        .retryOnConnectionFailure(true)
        .connectTimeout(4, TimeUnit.SECONDS)
        .readTimeout(8, TimeUnit.SECONDS)
        .callTimeout(8, TimeUnit.SECONDS)
        .connectionPool(ConnectionPool(0, 1, TimeUnit.SECONDS))
        .dns(object : Dns {
          override fun lookup(hostname: String): List<InetAddress> {
            if (hostname != url.host) throw UnknownHostException("unapproved_provider_host")
            return addresses
          }
        })
        .build()
    } catch (_: Exception) { return "error:provider_client" }
    return try { request(client, url) } finally { client.connectionPool.evictAll() }
  }

  // The sole production caller above supplies the vetted, pinned client.
  // JVM tests exercise real HTTPS response handling with a private test CA.
  internal fun request(client: OkHttpClient, url: HttpUrl): String {
    try {
      val request = Request.Builder().url(url).get()
        .header("Accept", "application/json")
        .header("Accept-Encoding", "identity")
        .header("User-Agent", "Movirune/0.1 (github.com/sidalikharef/movirune)")
        .build()
      client.newCall(request).execute().use { response ->
        if (response.code != 200) return "error:" + status(response.code)
        if (response.headers.values("Content-Encoding").any { !it.trim().equals("identity", true) })
          return "error:provider_encoding"
        if (response.header("Content-Type")?.startsWith("text/html", ignoreCase = true) == true)
          return "error:provider_response"
        val body = response.body ?: return "error:provider_response"
        return try { body.byteStream().use { readBounded(it, body.contentLength()) } }
        catch (error: Exception) {
          val code = failure(error)
          "error:" + if (code == "provider_connection") "provider_response" else code
        }
      }
    } catch (error: Exception) {
      return "error:" + failure(error)
    }
  }
}
