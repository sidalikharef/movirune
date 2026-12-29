// SPDX-License-Identifier: GPL-3.0-or-later
import AVFoundation
import Foundation

/// AVFoundation sees a private custom-scheme MP4 asset, not an upstream URL.
/// Every resource request is translated to a bounded range on exactly one
/// Rust-issued IPv4 loopback capability. No redirects, cookies, cache or
/// arbitrary network resources enter this loader.
enum VerifiedMP4Error: Error {
  case invalidCapability, invalidRange, unverifiedResponse, closed
}

struct VerifiedMP4Range: Equatable {
  let first: Int64
  let last: Int64
  let total: Int64

  var count: Int { Int(last - first + 1) }
  var header: String { "bytes=\(first)-\(last)" }

  init(first: Int64, last: Int64, total: Int64) throws {
    guard total > 0, total <= 8 * 1024 * 1024 * 1024,
          first >= 0, last >= first, last < total,
          last - first < 512 * 1024 else { throw VerifiedMP4Error.invalidRange }
    self.first = first
    self.last = last
    self.total = total
  }

  func accepts(_ response: HTTPURLResponse, address: URL) -> Bool {
    response.url == address &&
      response.statusCode == 206 &&
      response.value(forHTTPHeaderField: "Content-Range") == "bytes \(first)-\(last)/\(total)" &&
      response.value(forHTTPHeaderField: "Content-Length") == String(count) &&
      response.value(forHTTPHeaderField: "Content-Encoding") == nil
  }
}

final class VerifiedMP4RangeClient: NSObject, URLSessionDataDelegate, @unchecked Sendable {
  private final class Pending {
    let range: VerifiedMP4Range
    let completion: (Result<Data, Error>) -> Void
    var approved = false
    var data = Data()

    init(range: VerifiedMP4Range, completion: @escaping (Result<Data, Error>) -> Void) {
      self.range = range
      self.completion = completion
    }
  }

  let address: URL
  private let lock = NSLock()
  private var pending: [Int: Pending] = [:]
  private var closed = false
  private lazy var session: URLSession = {
    let config = URLSessionConfiguration.ephemeral
    config.urlCache = nil
    config.httpCookieStorage = nil
    config.httpShouldSetCookies = false
    config.urlCredentialStorage = nil
    config.requestCachePolicy = .reloadIgnoringLocalCacheData
    config.connectionProxyDictionary = [:]
    config.timeoutIntervalForRequest = 20
    config.timeoutIntervalForResource = 30
    config.httpMaximumConnectionsPerHost = 4
    let callbacks = OperationQueue()
    callbacks.maxConcurrentOperationCount = 1
    return URLSession(configuration: config, delegate: self, delegateQueue: callbacks)
  }()

  init(address: URL) { self.address = address }

  func fetch(_ range: VerifiedMP4Range, completion: @escaping (Result<Data, Error>) -> Void) -> URLSessionDataTask? {
    lock.lock()
    guard !closed, pending.count < 4 else {
      lock.unlock()
      completion(.failure(VerifiedMP4Error.closed))
      return nil
    }
    var request = URLRequest(url: address, cachePolicy: .reloadIgnoringLocalCacheData)
    request.httpMethod = "GET"
    request.setValue(range.header, forHTTPHeaderField: "Range")
    request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
    let task = session.dataTask(with: request)
    pending[task.taskIdentifier] = Pending(range: range, completion: completion)
    lock.unlock()
    task.resume()
    return task
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                  newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
    completionHandler(nil)
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                  completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
    lock.lock()
    let item = pending[dataTask.taskIdentifier]
    let valid = !closed && (response as? HTTPURLResponse).map {
      item?.range.accepts($0, address: address) == true
    } == true
    item?.approved = valid
    lock.unlock()
    completionHandler(valid ? .allow : .cancel)
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    lock.lock()
    guard !closed, let item = pending[dataTask.taskIdentifier], item.approved,
          data.count <= item.range.count - item.data.count else {
      lock.unlock()
      dataTask.cancel()
      return
    }
    item.data.append(data)
    lock.unlock()
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    lock.lock()
    let item = pending.removeValue(forKey: task.taskIdentifier)
    let valid = !closed && error == nil && item?.approved == true
    lock.unlock()
    guard let item else { return }
    if valid && item.data.count == item.range.count {
      item.completion(.success(item.data))
    } else {
      item.completion(.failure(VerifiedMP4Error.unverifiedResponse))
    }
  }

  func close() {
    lock.lock()
    guard !closed else { lock.unlock(); return }
    closed = true
    let callbacks = pending.values.map { $0.completion }
    pending.removeAll()
    lock.unlock()
    session.invalidateAndCancel()
    callbacks.forEach { $0(.failure(VerifiedMP4Error.closed)) }
  }
}

final class VerifiedMP4Loader: NSObject, AVAssetResourceLoaderDelegate {
  private final class Request {
    let loading: AVAssetResourceLoadingRequest
    var offset: Int64
    let end: Int64
    var task: URLSessionDataTask?

    init(loading: AVAssetResourceLoadingRequest, offset: Int64, end: Int64) {
      self.loading = loading
      self.offset = offset
      self.end = end
    }
  }

  private let queue = DispatchQueue(label: "org.movirune.ios.verified-mp4")
  let address: URL
  let length: Int64
  let assetURL: URL
  private let client: VerifiedMP4RangeClient
  private var requests: [ObjectIdentifier: Request] = [:]
  private var closed = false

  static func parseAddress(_ raw: String) -> URL? {
    guard let parts = URLComponents(string: raw), parts.scheme == "http", parts.host == "127.0.0.1",
          let port = parts.port, (1...65535).contains(port),
          parts.user == nil, parts.password == nil, parts.query == nil, parts.fragment == nil,
          parts.percentEncodedPath.range(of: #"^/[a-f0-9]{64}$"#, options: .regularExpression) != nil,
          let url = parts.url, url.absoluteString == raw else { return nil }
    return url
  }

  init(address raw: String, length: UInt64) throws {
    guard let local = Self.parseAddress(raw), length > 0, length <= 8 * 1024 * 1024 * 1024,
          var parts = URLComponents(url: local, resolvingAgainstBaseURL: false)
    else { throw VerifiedMP4Error.invalidCapability }
    parts.scheme = "movirune-verified"
    parts.path += ".mp4"
    guard let assetURL = parts.url else { throw VerifiedMP4Error.invalidCapability }
    address = local
    self.length = Int64(length)
    self.assetURL = assetURL
    client = VerifiedMP4RangeClient(address: local)
  }

  func makeAsset() -> AVURLAsset {
    let asset = AVURLAsset(url: assetURL)
    asset.resourceLoader.setDelegate(self, queue: queue)
    return asset
  }

  func resourceLoader(_ resourceLoader: AVAssetResourceLoader,
                      shouldWaitForLoadingOfRequestedResource loadingRequest: AVAssetResourceLoadingRequest) -> Bool {
    guard !closed, loadingRequest.request.url == assetURL else {
      loadingRequest.finishLoading(with: VerifiedMP4Error.invalidCapability)
      return true
    }
    if let information = loadingRequest.contentInformationRequest {
      information.contentType = AVFileType.mp4.rawValue
      information.contentLength = length
      information.isByteRangeAccessSupported = true
    }
    guard let data = loadingRequest.dataRequest else {
      loadingRequest.finishLoading()
      return true
    }
    let offset = max(data.currentOffset, data.requestedOffset)
    let (endOffset, overflow) = data.requestedOffset.addingReportingOverflow(Int64(data.requestedLength))
    guard data.requestedOffset >= 0, offset >= data.requestedOffset,
          data.requestedLength >= 0, data.requestsAllDataToEndOfResource || !overflow,
          requests.count < 4 else {
      loadingRequest.finishLoading(with: VerifiedMP4Error.invalidRange)
      return true
    }
    let end = data.requestsAllDataToEndOfResource ? length : min(endOffset, length)
    guard offset < end else { loadingRequest.finishLoading(); return true }
    let key = ObjectIdentifier(loadingRequest)
    let request = Request(loading: loadingRequest, offset: offset, end: end)
    requests[key] = request
    next(key, request)
    return true
  }

  private func next(_ key: ObjectIdentifier, _ request: Request) {
    guard !closed, requests[key] === request else { return }
    if request.offset >= request.end {
      requests.removeValue(forKey: key)
      request.loading.finishLoading()
      return
    }
    do {
      let range = try VerifiedMP4Range(first: request.offset, last: min(request.end - 1, request.offset + 512 * 1024 - 1), total: length)
      request.task = client.fetch(range) { [weak self, weak request] result in
        guard let self, let request else { return }
        self.queue.async {
          guard !self.closed, self.requests[key] === request else { return }
          switch result {
          case .success(let bytes):
            request.loading.dataRequest?.respond(with: bytes)
            request.offset += Int64(bytes.count)
            self.next(key, request)
          case .failure:
            self.requests.removeValue(forKey: key)
            request.loading.finishLoading(with: VerifiedMP4Error.unverifiedResponse)
          }
        }
      }
    } catch {
      requests.removeValue(forKey: key)
      request.loading.finishLoading(with: VerifiedMP4Error.invalidRange)
    }
  }

  func resourceLoader(_ resourceLoader: AVAssetResourceLoader,
                      didCancel loadingRequest: AVAssetResourceLoadingRequest) {
    requests.removeValue(forKey: ObjectIdentifier(loadingRequest))?.task?.cancel()
  }

  func close() {
    queue.async {
      guard !self.closed else { return }
      self.closed = true
      let current = Array(self.requests.values)
      self.requests.removeAll()
      for request in current {
        request.task?.cancel()
        request.loading.finishLoading(with: VerifiedMP4Error.closed)
      }
      self.client.close()
    }
  }
}
