import Foundation

/// One small request that proves an AI endpoint answers.
enum AICheck {
  struct Config {
    var provider: String = "ollama"
    var baseUrl: String = "http://127.0.0.1:11434"
    var model: String = ""
    var apiKey: String = ""
  }

  static func test(
    _ config: Config, done: @escaping (Result<String, Error>) -> Void
  ) {
    let base = config.baseUrl.trimmingCharacters(in: .whitespacesAndNewlines)
    let root = base.hasSuffix("/") ? String(base.dropLast()) : base
    let local = config.provider == "ollama" || config.provider == "lmstudio"
    let path = local ? "/api/chat" : "/chat/completions"
    guard let url = URL(string: root + path) else {
      done(.failure(
        failure("The base URL is not a URL.")))
      return
    }
    if config.model.isEmpty {
      done(.failure(failure("Choose a model first.")))
      return
    }

    var body: [String: Any] = [
      "model": config.model,
      "messages": [
        ["role": "user", "content": "Reply with the single word: ready"]
      ],
      "stream": false,
    ]
    if local { body["stream"] = false }

    var request = URLRequest(url: url)
    request.httpMethod = "POST"
    request.timeoutInterval = 30
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    if !local, !config.apiKey.isEmpty {
      request.setValue(
        "Bearer \(config.apiKey)", forHTTPHeaderField: "Authorization")
    }
    request.httpBody = try? JSONSerialization.data(withJSONObject: body)

    URLSession.shared.dataTask(with: request) { data, response, error in
      let finish: (Result<String, Error>) -> Void = { result in
        DispatchQueue.main.async { done(result) }
      }
      if let error {
        finish(.failure(error))
        return
      }
      guard let data, let payload = try? JSONSerialization.jsonObject(with: data)
        as? [String: Any]
      else {
        finish(.failure(failure("The endpoint sent an answer the app cannot read.")))
        return
      }
      if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
        let text = (payload["error"] as? [String: Any])?["message"] as? String
          ?? (payload["error"] as? String)
          ?? "HTTP \(http.statusCode)"
        finish(.failure(failure(text)))
        return
      }
      let content: String?
      if let message = payload["message"] as? [String: Any] {
        content = message["content"] as? String
      } else if let choices = payload["choices"] as? [[String: Any]],
        let message = choices.first?["message"] as? [String: Any]
      {
        content = message["content"] as? String
      } else {
        content = nil
      }
      guard let content, !content.isEmpty else {
        finish(.failure(failure("The endpoint answered without text.")))
        return
      }
      finish(.success(content.trimmingCharacters(in: .whitespacesAndNewlines)))
    }.resume()
  }

  private static func failure(_ text: String) -> NSError {
    NSError(
      domain: "muesli.ai", code: 1,
      userInfo: [NSLocalizedDescriptionKey: text])
  }
}
