// SPDX-License-Identifier: GPL-3.0-or-later
package expo.modules.movirunetransport

import java.io.ByteArrayInputStream
import java.io.IOException
import java.net.ConnectException
import java.net.InetAddress
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import javax.net.ssl.SSLHandshakeException
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.junit.Assert.*
import org.junit.Test

class ProviderHttpTest {
  @Test fun validHttpsAndStrictAuthority() {
    assertEquals("https://provider.example.org/catalog/stream.json", ProviderHttp.target("https://provider.example.org/catalog/stream.json").toString())
    assertEquals("token=private-config", ProviderHttp.target("https://provider.example.org/path?token=private-config").query)
    for (url in listOf("http://provider.example.org/path", "https://u:p@provider.example.org", "https://@provider.example.org", "https://127.0.0.1/path", "https://x.local/path", "https://x.internal/path", "https://provider.example.org:444/", "https://provider.example.org/#secret", "https://provider.example.org/\\fake", "https://provider.example.org/\n", "https://provider.example.org/" + "a".repeat(16384))) {
      val failure = runCatching { ProviderHttp.target(url) }.exceptionOrNull()
      assertNotNull(url.take(80), failure)
      assertEquals("provider_address", ProviderHttp.failure(failure!!))
    }
  }

  @Test fun publicDnsAndNoMixedPrivateAnswers() {
    fun addr(value: String) = InetAddress.getByName(value)
    val ipv4 = addr("8.8.8.8")
    val ipv6 = addr("2606:4700::1111")
    assertEquals(listOf(ipv4, ipv6), ProviderHttp.checkedAddresses(listOf(ipv6, ipv4, ipv4)))
    for (bad in listOf("127.0.0.1", "0.0.0.0", "10.0.0.1", "100.64.0.1", "169.254.169.254", "172.16.0.1", "192.168.1.1", "192.0.2.1", "198.18.0.1", "198.51.100.1", "203.0.113.1", "224.0.0.1", "::1", "fe80::1", "fc00::1", "2001:db8::1", "2002::1", "3fff::1")) {
      assertFalse(bad, ProviderHttp.publicAddress(addr(bad)))
      val error = runCatching { ProviderHttp.checkedAddresses(listOf(ipv4, addr(bad))) }.exceptionOrNull()
      assertNotNull(bad, error)
      assertEquals("provider_address", ProviderHttp.failure(error!!))
    }
    assertTrue(runCatching { ProviderHttp.checkedAddresses(emptyList()) }.isFailure)
    assertTrue(runCatching { ProviderHttp.checkedAddresses(List(33) { ipv4 }) }.isFailure)
  }

  @Test fun boundedUtf8Response() {
    val bytes = """{"streams":[]}""".toByteArray()
    assertEquals("""{"streams":[]}""", ProviderHttp.readBounded(ByteArrayInputStream(bytes), -1))
    val cap = 512 * 1024
    assertEquals(cap, ProviderHttp.readBounded(ByteArrayInputStream(ByteArray(cap) { 65 }), cap.toLong()).length)
    for (size in listOf(-1L, (cap + 1).toLong())) {
      val failure = runCatching { ProviderHttp.readBounded(ByteArrayInputStream(ByteArray(cap + 1)), size) }.exceptionOrNull()
      assertEquals("provider_too_large", ProviderHttp.failure(failure!!))
    }
    val malformed = runCatching { ProviderHttp.readBounded(ByteArrayInputStream(byteArrayOf(0xc3.toByte(), 0x28)), -1) }.exceptionOrNull()
    assertEquals("provider_response", ProviderHttp.failure(malformed!!))
  }

  @Test fun diagnosticsNeverIncludeUrlsOrSecrets() {
    assertEquals("provider_tls", ProviderHttp.failure(IOException("https://secret.invalid/private", SSLHandshakeException("password=secret"))))
    assertEquals("provider_address", ProviderHttp.failure(UnknownHostException("secret.invalid")))
    assertEquals("provider_socket", ProviderHttp.failure(ConnectException("secret.invalid")))
    assertEquals("provider_timeout", ProviderHttp.failure(SocketTimeoutException("token=secret")))
    assertEquals("provider_connection", ProviderHttp.failure(IOException("private URL")))
    assertEquals("provider_redirect", ProviderHttp.status(307))
    assertEquals("provider_denied", ProviderHttp.status(403))
    assertEquals("provider_not_found", ProviderHttp.status(410))
    assertEquals("provider_rate_limited", ProviderHttp.status(429))
    assertEquals("provider_server_error", ProviderHttp.status(503))
    assertEquals("provider_http_error", ProviderHttp.status(204))
  }


  @Test fun actualTlsJsonAndResponsePolicy() {
    // Local test-only certificate and trust, never used by production fetch().
    val cert = HeldCertificate.Builder().addSubjectAlternativeName("localhost").build()
    val serverTls = HandshakeCertificates.Builder().heldCertificate(cert).build()
    val clientTls = HandshakeCertificates.Builder().addTrustedCertificate(cert.certificate).build()
    MockWebServer().use { server ->
      server.useHttps(serverTls.sslSocketFactory(), false)
      server.start()
      val http = OkHttpClient.Builder()
        .sslSocketFactory(clientTls.sslSocketFactory(), clientTls.trustManager)
        .followRedirects(false).followSslRedirects(false).build()
      val url = server.url("/stream/owned_sample.json")
      val untrusted = OkHttpClient.Builder().followRedirects(false).build()
      // A certificate that has not been trusted must fail before sending HTTP.
      try { assertEquals("error:provider_tls", ProviderHttp.request(untrusted, url)) }
      finally { untrusted.connectionPool.evictAll() }
      try {
        server.enqueue(MockResponse().setHeader("Content-Type", "application/json")
          .setBody("""{"streams":[{"name":"Original sample"}]}"""))
        assertEquals("""{"streams":[{"name":"Original sample"}]}""", ProviderHttp.request(http, url))
        val request = server.takeRequest()
        assertEquals("GET", request.method)
        assertEquals("application/json", request.getHeader("Accept"))
        assertEquals("identity", request.getHeader("Accept-Encoding"))
        assertNull(request.getHeader("Cookie"))
        assertNull(request.getHeader("Authorization"))
        server.enqueue(MockResponse().setResponseCode(307).setHeader("Location", server.url("/unexpected")))
        assertEquals("error:provider_redirect", ProviderHttp.request(http, url))
        assertEquals(2, server.requestCount)
        server.enqueue(MockResponse().setHeader("Content-Type", "text/html").setBody("<html>private</html>"))
        assertEquals("error:provider_response", ProviderHttp.request(http, url))
        server.enqueue(MockResponse().setHeader("Content-Encoding", "gzip").setBody("bad"))
        assertEquals("error:provider_encoding", ProviderHttp.request(http, url))
        server.enqueue(MockResponse().setBody("a".repeat(512 * 1024 + 1)))
        assertEquals("error:provider_too_large", ProviderHttp.request(http, url))
      } finally { http.connectionPool.evictAll() }
    }
  }

  @Test fun invalidDestinationsFailWithoutNetwork() {
    assertEquals("error:provider_address", ProviderHttp.fetch("https://127.0.0.1/secure"))
    assertEquals("error:provider_address", ProviderHttp.fetch("http://provider.example.org/"))
  }
}
