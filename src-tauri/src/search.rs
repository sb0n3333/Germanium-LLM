use base64::Engine as _;
use quick_xml::events::Event;
use quick_xml::Reader;
use scraper::{Html, Selector};
use serde::Serialize;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub title: String,
    pub url: String,
    pub snippet: String,
}

pub const DEFAULT_SEARXNG_URL: &str = "";

const DESKTOP_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 \
    (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/// Providers that do not require an API key.
pub fn is_keyless(provider: &str) -> bool {
    matches!(provider, "duckduckgo" | "bing" | "searxng")
}

/// Whether a provider can actually run a search with the current config.
pub fn is_ready(provider: &str, has_key: bool, searxng_url: &str) -> bool {
    match provider {
        "none" | "" => false,
        "duckduckgo" | "bing" => true,
        // SearXNG needs an instance URL; there is no hidden Bing fallback.
        "searxng" => !searxng_url.trim().is_empty(),
        _ => has_key,
    }
}

/// Read a response body without buffering an unbounded page in memory.
async fn body_text_limited(response: reqwest::Response, limit: usize) -> String {
    let mut buffer: Vec<u8> = Vec::new();
    let mut response = response;
    while let Ok(Some(chunk)) = response.chunk().await {
        if buffer.len() + chunk.len() > limit {
            let room = limit.saturating_sub(buffer.len());
            buffer.extend_from_slice(&chunk[..room]);
            break;
        }
        buffer.extend_from_slice(&chunk);
    }
    String::from_utf8_lossy(&buffer).into_owned()
}

/// SearXNG instances expose `/search`; accept a configured URL with or without it.
fn searxng_search_url(base: &str) -> String {
    let trimmed = base.trim().trim_end_matches('/');
    if trimmed.ends_with("/search") {
        trimmed.to_string()
    } else {
        format!("{trimmed}/search")
    }
}

pub async fn web_search(
    client: &reqwest::Client,
    provider: &str,
    key: &str,
    searxng_url: &str,
    yandex_folder: &str,
    query: &str,
) -> Result<Vec<SearchResult>, String> {
    if !is_keyless(provider) && key.trim().is_empty() {
        return Err("search API key is not configured".to_string());
    }
    if provider == "yandex" && yandex_folder.trim().is_empty() {
        return Err("Yandex folder id is not configured".to_string());
    }

    let results = match provider {
        "duckduckgo" => duckduckgo(client, query).await,
        "bing" => bing(client, query).await,
        "yandex" => yandex(client, key, yandex_folder, query).await,
        "searxng" if searxng_url.trim().is_empty() => {
            Err("SearXNG instance URL is not configured".to_string())
        }
        "searxng" => searxng(client, searxng_url, query).await,
        "tavily" => tavily(client, key, query).await,
        "brave" => brave(client, key, query).await,
        "serper" => serper(client, key, query).await,
        other => Err(format!("unknown search provider: {other}")),
    }?;

    // Backends regularly return the same page from several result slots.
    let mut seen = std::collections::HashSet::new();
    Ok(results
        .into_iter()
        .filter(|result| seen.insert(result.url.trim_end_matches('/').to_lowercase()))
        .collect())
}

fn clean(text: String) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn text_of(el: &scraper::ElementRef) -> String {
    clean(el.text().collect::<Vec<_>>().join(" "))
}

/// Strip HTML markup that RSS/Atom descriptions often embed.
fn plain_text(html: &str) -> String {
    if html.contains('<') {
        let doc = Html::parse_fragment(html);
        clean(doc.root_element().text().collect::<Vec<_>>().join(" "))
    } else {
        clean(html.to_string())
    }
}

fn ddg_real_url(href: &str) -> String {
    let full = if href.starts_with("//") {
        format!("https:{href}")
    } else if href.starts_with('/') {
        format!("https://duckduckgo.com{href}")
    } else {
        href.to_string()
    };

    if let Ok(url) = reqwest::Url::parse(&full) {
        if let Some((_, value)) = url.query_pairs().find(|(k, _)| k == "uddg") {
            return value.to_string();
        }
    }
    full
}

async fn duckduckgo_direct(
    client: &reqwest::Client,
    endpoint: &str,
    query: &str,
) -> Result<Vec<SearchResult>, String> {
    let response = client
        .get(endpoint)
        .timeout(std::time::Duration::from_secs(25))
        .query(&[("q", query)])
        .header("User-Agent", DESKTOP_UA)
        .header(
            "Accept",
            "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        )
        .header("Accept-Language", "en-US,en;q=0.9")
        .header("Referer", "https://duckduckgo.com/")
        .send()
        .await
        .map_err(|e| format!("DuckDuckGo request failed: {e}"))?;

    let status = response.status();
    let body = body_text_limited(response, 2 * 1024 * 1024).await;

    if !status.is_success() {
        return Err(format!("DuckDuckGo HTTP {}", status.as_u16()));
    }

    let lower = body.to_lowercase();
    if lower.contains("anomaly-modal") || lower.contains("unusual traffic") {
        return Err(
            "DuckDuckGo blocked the request (captcha). Try SearXNG or another provider."
                .to_string(),
        );
    }

    let doc = Html::parse_document(&body);
    let result_sel = Selector::parse(".result").map_err(|_| "bad selector".to_string())?;
    let link_sel = Selector::parse("a.result__a").map_err(|_| "bad selector".to_string())?;
    let snippet_sel =
        Selector::parse(".result__snippet").map_err(|_| "bad selector".to_string())?;

    let mut results = Vec::new();
    for node in doc.select(&result_sel) {
        let Some(link) = node.select(&link_sel).next() else {
            continue;
        };
        let title = text_of(&link);
        let href = link.value().attr("href").unwrap_or("");
        if title.is_empty() || href.is_empty() {
            continue;
        }
        let snippet = node
            .select(&snippet_sel)
            .next()
            .map(|n| text_of(&n))
            .unwrap_or_default();

        results.push(SearchResult {
            title,
            url: ddg_real_url(href),
            snippet,
        });

        if results.len() >= 5 {
            break;
        }
    }

    Ok(results)
}

fn looks_like_news(query: &str) -> bool {
    let lower = query.to_lowercase();
    [
        "news",
        "headline",
        "breaking",
        "latest",
        "today",
        "current events",
        "новост",
        "последн",
        "сегодня",
        "срочн",
    ]
    .iter()
    .any(|keyword| lower.contains(keyword))
}

async fn duckduckgo(
    client: &reqwest::Client,
    query: &str,
) -> Result<Vec<SearchResult>, String> {
    let endpoints = [
        "https://html.duckduckgo.com/html/",
        "https://duckduckgo.com/html/",
    ];
    let mut last_error = String::from("DuckDuckGo returned no results");
    for endpoint in endpoints {
        match duckduckgo_direct(client, endpoint, query).await {
            Ok(results) if !results.is_empty() => return Ok(results),
            Ok(_) => continue,
            Err(error) => last_error = error,
        }
    }
    Err(last_error)
}

async fn bing(
    client: &reqwest::Client,
    query: &str,
) -> Result<Vec<SearchResult>, String> {
    let news_query = looks_like_news(query);
    let mut collected: Vec<SearchResult> = Vec::new();

    if news_query {
        if let Ok(results) = bing_rss(client, query, true).await {
            collected.extend(results);
        }
    }
    if let Ok(results) = bing_rss(client, query, false).await {
        collected.extend(results);
    }
    if collected.is_empty() {
        if let Ok(results) = bing_rss(client, query, true).await {
            collected.extend(results);
        }
    }

    let mut seen = std::collections::HashSet::new();
    collected.retain(|result| !result.url.is_empty() && seen.insert(result.url.clone()));
    collected.truncate(6);

    if collected.is_empty() {
        Err("Bing returned no results".to_string())
    } else {
        Ok(collected)
    }
}

async fn bing_rss(
    client: &reqwest::Client,
    query: &str,
    news: bool,
) -> Result<Vec<SearchResult>, String> {
    let endpoint = if news {
        "https://www.bing.com/news/search"
    } else {
        "https://www.bing.com/search"
    };
    let mut url = reqwest::Url::parse(endpoint).map_err(|e| e.to_string())?;
    url.query_pairs_mut()
        .append_pair("q", query)
        .append_pair("format", "rss")
        .append_pair("setlang", "en-US")
        .append_pair("cc", "US")
        .append_pair("mkt", "en-US");

    let response = client
        .get(url)
        .timeout(std::time::Duration::from_secs(25))
        .header(
            "Accept",
            "application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
        )
        .header("Accept-Language", "en-US,en;q=0.9")
        .send()
        .await
        .map_err(|e| format!("Bing request failed: {e}"))?;

    let status = response.status();
    let body = body_text_limited(response, 2 * 1024 * 1024).await;
    if !status.is_success() {
        return Err(format!("Bing HTTP {}", status.as_u16()));
    }

    Ok(parse_rss(&body, 6))
}

fn bing_real_url(href: &str) -> String {
    if let Ok(url) = reqwest::Url::parse(href) {
        if let Some((_, value)) = url.query_pairs().find(|(key, _)| key == "url") {
            return value.into_owned();
        }
    }
    href.to_string()
}

fn parse_rss(xml: &str, limit: usize) -> Vec<SearchResult> {
    let mut reader = Reader::from_str(xml);
    let mut results = Vec::new();
    let mut in_item = false;
    let mut field: Option<u8> = None;
    let mut title = String::new();
    let mut link = String::new();
    let mut description = String::new();
    let mut buffer = Vec::new();

    loop {
        match reader.read_event_into(&mut buffer) {
            Ok(Event::Start(event)) => match event.name().as_ref() {
                b"item" => {
                    in_item = true;
                    title.clear();
                    link.clear();
                    description.clear();
                }
                b"title" if in_item => field = Some(1),
                b"link" if in_item => field = Some(2),
                b"description" if in_item => field = Some(3),
                _ => {}
            },
            Ok(Event::Text(event)) => {
                if in_item {
                    if let Some(kind) = field {
                        let text = event
                            .unescape()
                            .map(|value| value.into_owned())
                            .unwrap_or_default();
                        match kind {
                            1 => title.push_str(&text),
                            2 => link.push_str(&text),
                            _ => description.push_str(&text),
                        }
                    }
                }
            }
            Ok(Event::CData(event)) => {
                if in_item {
                    if let Some(kind) = field {
                        let text = String::from_utf8_lossy(event.as_ref()).to_string();
                        match kind {
                            1 => title.push_str(&text),
                            2 => link.push_str(&text),
                            _ => description.push_str(&text),
                        }
                    }
                }
            }
            Ok(Event::End(event)) => {
                match event.name().as_ref() {
                    b"item" => {
                        in_item = false;
                        field = None;
                        let title = clean(title.clone());
                        let url = bing_real_url(link.trim());
                        if !title.is_empty() && !url.is_empty() {
                            results.push(SearchResult {
                                title,
                                url,
                                snippet: plain_text(&description),
                            });
                            if results.len() >= limit {
                                break;
                            }
                        }
                    }
                    b"title" | b"link" | b"description" => field = None,
                    _ => {}
                }
            }
            Ok(Event::Eof) => break,
            Err(_) => break,
            _ => {}
        }
        buffer.clear();
    }

    results
}

async fn searxng(
    client: &reqwest::Client,
    base: &str,
    query: &str,
) -> Result<Vec<SearchResult>, String> {
    let base = base.trim();
    if base.is_empty() {
        return Err("SearXNG instance URL is not configured".to_string());
    }
    let base = base.trim_end_matches('/');

    let response = client
        .get(searxng_search_url(base))
        .timeout(std::time::Duration::from_secs(25))
        .query(&[("q", query), ("format", "json")])
        .header("Accept", "application/json, text/html")
        .send()
        .await
        .map_err(|e| format!("search request failed: {e}"))?;

    let status = response.status();
    let body = body_text_limited(response, 2 * 1024 * 1024).await;
    if !status.is_success() {
        return Err(format!("SearXNG HTTP {}", status.as_u16()));
    }

    // Prefer the JSON API when the instance allows it. An empty `results`
    // array usually means the instance rejected the JSON format, so fall
    // through to the HTML parser instead of reporting "nothing found".
    if let Ok(value) = serde_json::from_str::<serde_json::Value>(&body) {
        let results = value["results"]
            .as_array()
            .map(|arr| {
                arr.iter()
                    .filter_map(|r| {
                        let url = r["url"].as_str().unwrap_or("");
                        if url.is_empty() {
                            return None;
                        }
                        Some(SearchResult {
                            title: r["title"].as_str().unwrap_or("").to_string(),
                            url: url.to_string(),
                            snippet: r["content"].as_str().unwrap_or("").to_string(),
                        })
                    })
                    .take(5)
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();
        if !results.is_empty() {
            return Ok(results);
        }
    }

    // Fall back to parsing the HTML page.
    let doc = Html::parse_document(&body);
    let article_sel = Selector::parse("article.result").map_err(|_| "bad selector".to_string())?;
    let link_sel = Selector::parse("h3 a").map_err(|_| "bad selector".to_string())?;
    let content_sel = Selector::parse(".content").map_err(|_| "bad selector".to_string())?;

    let mut results = Vec::new();
    for node in doc.select(&article_sel) {
        let Some(link) = node.select(&link_sel).next() else {
            continue;
        };
        let title = text_of(&link);
        let url = link.value().attr("href").unwrap_or("").to_string();
        if title.is_empty() || url.is_empty() {
            continue;
        }
        let snippet = node
            .select(&content_sel)
            .next()
            .map(|n| text_of(&n))
            .unwrap_or_default();
        results.push(SearchResult {
            title,
            url,
            snippet,
        });
        if results.len() >= 5 {
            break;
        }
    }

    if results.is_empty() {
        return Err(format!(
            "SearXNG at {base} did not return results (JSON API may be disabled)"
        ));
    }

    Ok(results)
}

async fn tavily(
    client: &reqwest::Client,
    key: &str,
    query: &str,
) -> Result<Vec<SearchResult>, String> {
    let response = client
        .post("https://api.tavily.com/search")
        .timeout(std::time::Duration::from_secs(25))
        .json(&serde_json::json!({
            "api_key": key,
            "query": query,
            "max_results": 5,
            "search_depth": "basic",
        }))
        .send()
        .await
        .map_err(|e| format!("search request failed: {e}"))?;

    let status = response.status();
    let text = response.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!(
            "search HTTP {}: {}",
            status.as_u16(),
            text.chars().take(300).collect::<String>()
        ));
    }

    let value: serde_json::Value =
        serde_json::from_str(&text).map_err(|_| "search: unexpected response".to_string())?;

    let results = value["results"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .map(|r| SearchResult {
                    title: r["title"].as_str().unwrap_or("").to_string(),
                    url: r["url"].as_str().unwrap_or("").to_string(),
                    snippet: r["content"].as_str().unwrap_or("").to_string(),
                })
                .collect()
        })
        .unwrap_or_default();

    Ok(results)
}

async fn brave(
    client: &reqwest::Client,
    key: &str,
    query: &str,
) -> Result<Vec<SearchResult>, String> {
    let mut url = reqwest::Url::parse("https://api.search.brave.com/res/v1/web/search")
        .map_err(|e| e.to_string())?;
    url.query_pairs_mut()
        .append_pair("q", query)
        .append_pair("count", "5");

    let response = client
        .get(url)
        .timeout(std::time::Duration::from_secs(25))
        .header("Accept", "application/json")
        .header("X-Subscription-Token", key)
        .send()
        .await
        .map_err(|e| format!("search request failed: {e}"))?;

    let status = response.status();
    let text = response.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!(
            "search HTTP {}: {}",
            status.as_u16(),
            text.chars().take(300).collect::<String>()
        ));
    }

    let value: serde_json::Value =
        serde_json::from_str(&text).map_err(|_| "search: unexpected response".to_string())?;

    let results = value["web"]["results"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .map(|r| SearchResult {
                    title: r["title"].as_str().unwrap_or("").to_string(),
                    url: r["url"].as_str().unwrap_or("").to_string(),
                    snippet: r["description"].as_str().unwrap_or("").to_string(),
                })
                .collect()
        })
        .unwrap_or_default();

    Ok(results)
}

async fn serper(
    client: &reqwest::Client,
    key: &str,
    query: &str,
) -> Result<Vec<SearchResult>, String> {
    let response = client
        .post("https://google.serper.dev/search")
        .timeout(std::time::Duration::from_secs(25))
        .header("X-API-KEY", key)
        .json(&serde_json::json!({ "q": query, "num": 5 }))
        .send()
        .await
        .map_err(|e| format!("search request failed: {e}"))?;

    let status = response.status();
    let text = response.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!(
            "search HTTP {}: {}",
            status.as_u16(),
            text.chars().take(300).collect::<String>()
        ));
    }

    let value: serde_json::Value =
        serde_json::from_str(&text).map_err(|_| "search: unexpected response".to_string())?;

    let results = value["organic"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .map(|r| SearchResult {
                    title: r["title"].as_str().unwrap_or("").to_string(),
                    url: r["link"].as_str().unwrap_or("").to_string(),
                    snippet: r["snippet"].as_str().unwrap_or("").to_string(),
                })
                .collect()
        })
        .unwrap_or_default();

    Ok(results)
}

async fn yandex(
    client: &reqwest::Client,
    key: &str,
    folder_id: &str,
    query: &str,
) -> Result<Vec<SearchResult>, String> {
    if folder_id.trim().is_empty() {
        return Err("Yandex folderId is not configured".to_string());
    }
    let body = serde_json::json!({
        "query": {
            "searchType": "SEARCH_TYPE_RU",
            "queryText": query,
            "page": "0"
        },
        "folderId": folder_id.trim(),
        "responseFormat": "FORMAT_JSON"
    });
    let response = client
        .post("https://searchapi.api.cloud.yandex.net/v2/web/search")
        .timeout(std::time::Duration::from_secs(30))
        .header("Authorization", format!("Api-Key {}", key.trim()))
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Yandex request failed: {e}"))?;

    let status = response.status();
    let text = response.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!(
            "Yandex HTTP {}: {}",
            status.as_u16(),
            text.chars().take(300).collect::<String>()
        ));
    }
    let value: serde_json::Value =
        serde_json::from_str(&text).map_err(|_| "Yandex: unexpected response".to_string())?;

    if let Some(raw) = value["rawData"].as_str() {
        let decoded = base64::engine::general_purpose::STANDARD
            .decode(raw.trim())
            .or_else(|_| base64::engine::general_purpose::URL_SAFE.decode(raw.trim()))
            .map_err(|e| format!("Yandex rawData: {e}"))?;
        let decoded = String::from_utf8_lossy(&decoded);
        if decoded.trim_start().starts_with('<') {
            return Ok(parse_yandex_xml(&decoded, 6));
        }
        if let Ok(inner) = serde_json::from_str::<serde_json::Value>(&decoded) {
            let results = yandex_json_results(&inner);
            if !results.is_empty() {
                return Ok(results);
            }
        }
    }

    let results = yandex_json_results(&value);
    if results.is_empty() {
        Err("Yandex returned no results".to_string())
    } else {
        Ok(results)
    }
}

fn yandex_json_results(value: &serde_json::Value) -> Vec<SearchResult> {
    let array = ["documents", "results", "items", "organic"]
        .iter()
        .find_map(|key| value.get(*key).and_then(|v| v.as_array()));
    let Some(array) = array else {
        return Vec::new();
    };
    array
        .iter()
        .filter_map(|item| {
            let url = item["url"].as_str().unwrap_or("").trim().to_string();
            if url.is_empty() {
                return None;
            }
            let title = item["title"]
                .as_str()
                .or_else(|| item["name"].as_str())
                .unwrap_or("")
                .to_string();
            let snippet = if let Some(text) = item["snippet"].as_str() {
                text.to_string()
            } else if let Some(text) = item["description"].as_str() {
                text.to_string()
            } else {
                item["passages"]
                    .as_array()
                    .map(|passages| {
                        passages
                            .iter()
                            .filter_map(|p| {
                                p.as_str().or_else(|| p["text"].as_str())
                            })
                            .collect::<Vec<_>>()
                            .join(" ")
                    })
                    .unwrap_or_default()
            };
            Some(SearchResult {
                title: clean(title),
                url,
                snippet: clean(snippet),
            })
        })
        .take(6)
        .collect()
}

fn parse_yandex_xml(xml: &str, limit: usize) -> Vec<SearchResult> {
    let mut reader = Reader::from_str(xml);
    let mut results = Vec::new();
    let mut in_doc = false;
    let mut field: Option<u8> = None;
    let mut url = String::new();
    let mut title = String::new();
    let mut passages = String::new();
    let mut buffer = Vec::new();

    loop {
        match reader.read_event_into(&mut buffer) {
            Ok(Event::Start(event)) => match event.name().as_ref() {
                b"doc" => {
                    in_doc = true;
                    url.clear();
                    title.clear();
                    passages.clear();
                }
                b"url" if in_doc => field = Some(1),
                b"title" if in_doc => field = Some(2),
                b"passage" if in_doc => field = Some(3),
                _ => {}
            },
            Ok(Event::Text(event)) => {
                if in_doc {
                    if let Some(kind) = field {
                        let text = event
                            .unescape()
                            .map(|value| value.into_owned())
                            .unwrap_or_default();
                        match kind {
                            1 => url.push_str(&text),
                            2 => title.push_str(&text),
                            _ => {
                                if !passages.is_empty() {
                                    passages.push(' ');
                                }
                                passages.push_str(&text);
                            }
                        }
                    }
                }
            }
            Ok(Event::End(event)) => {
                match event.name().as_ref() {
                    b"doc" => {
                        in_doc = false;
                        field = None;
                        let url = url.trim().to_string();
                        if !url.is_empty() && !title.trim().is_empty() {
                            results.push(SearchResult {
                                title: clean(title.clone()),
                                url,
                                snippet: clean(passages.clone()),
                            });
                            if results.len() >= limit {
                                break;
                            }
                        }
                    }
                    b"url" | b"title" | b"passage" => field = None,
                    _ => {}
                }
            }
            Ok(Event::Eof) => break,
            Err(_) => break,
            _ => {}
        }
        buffer.clear();
    }
    results
}

pub fn results_to_text(results: &[SearchResult]) -> String {
    if results.is_empty() {
        return "No results found.".to_string();
    }
    results
        .iter()
        .enumerate()
        .map(|(i, r)| format!("{}. {}\n{}\n{}", i + 1, r.title, r.url, r.snippet))
        .collect::<Vec<_>>()
        .join("\n\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn searxng_url_is_not_doubled() {
        assert_eq!(
            searxng_search_url("https://searx.example"),
            "https://searx.example/search"
        );
        assert_eq!(
            searxng_search_url("https://searx.example/"),
            "https://searx.example/search"
        );
        assert_eq!(
            searxng_search_url("https://searx.example/search"),
            "https://searx.example/search"
        );
        assert_eq!(
            searxng_search_url("https://searx.example/search/"),
            "https://searx.example/search"
        );
        assert_eq!(
            searxng_search_url("https://searx.example/instance/search"),
            "https://searx.example/instance/search"
        );
    }

    #[test]
    fn rss_description_markup_is_stripped() {
        assert_eq!(plain_text("a <b>bold</b> move"), "a bold move");
        assert_eq!(plain_text("plain text"), "plain text");
        assert_eq!(plain_text("<a href=\"x\">link</a> tail"), "link tail");
    }

    #[test]
    fn yandex_needs_a_folder_id() {
        // No API call: `web_search` fails before touching the network.
        let client = reqwest::Client::new();
        let result = tauri::async_runtime::block_on(web_search(
            &client, "yandex", "key", "", "", "query",
        ));
        let error = result.err().unwrap_or_default();
        assert!(error.contains("folder id"), "unexpected error: {error}");
    }
}
