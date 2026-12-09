//! SSE framing over raw bytes.
//!
//! Decoding must never happen per network chunk: a UTF-8 sequence can be
//! split across chunks, and calling `from_utf8_lossy` on each chunk replaces
//! both halves of a split character with U+FFFD. That corruption is silent
//! (valid Unicode, valid JSON), so it used to reach the database and tool
//! arguments unnoticed. We buffer bytes and decode only complete events.

/// An event larger than this is treated as a broken stream rather than
/// silently growing memory forever.
const MAX_BUFFER: usize = 8 * 1024 * 1024;

#[derive(Default)]
pub struct SseDecoder {
    buf: Vec<u8>,
}

impl SseDecoder {
    pub fn new() -> Self {
        Self::default()
    }

    /// Feed raw bytes, get back every complete event body.
    ///
    /// The returned frame keeps its `data:` lines but not the blank-line
    /// terminator, so callers can keep parsing it line by line.
    pub fn push(&mut self, chunk: &[u8]) -> Result<Vec<String>, String> {
        self.buf.extend_from_slice(chunk);
        if self.buf.len() > MAX_BUFFER {
            return Err("an SSE event exceeded the 8 MB buffer limit".to_string());
        }
        let mut frames = Vec::new();
        while let Some((index, delim_len)) = next_terminator(&self.buf) {
            let drained: Vec<u8> = self.buf.drain(..index + delim_len).collect();
            frames.push(decode_frame(&drained[..index]));
        }
        Ok(frames)
    }

    /// Anything left when the stream closes without a final blank line. Kept
    /// for callers that read a stream to EOF; chat streams drop a partial
    /// frame on purpose, because an unterminated event is incomplete data.
    #[allow(dead_code)]
    pub fn finish(&mut self) -> Option<String> {
        if self.buf.is_empty() {
            return None;
        }
        let rest = std::mem::take(&mut self.buf);
        let frame = decode_frame(&rest);
        (!frame.trim().is_empty()).then_some(frame)
    }
}

/// Frame boundaries are ASCII, so a frame never ends in the middle of a
/// multi-byte character and decoding the whole frame at once is lossless.
fn decode_frame(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).replace("\r\n", "\n")
}

/// Incremental UTF-8 decoding for byte streams the caller frames by ASCII
/// delimiters itself (JSON-RPC over SSE, line-delimited transports).
///
/// Only complete characters are returned; a trailing partial sequence is kept
/// until the next chunk. Without this, `from_utf8_lossy` on each chunk turns a
/// split Cyrillic or CJK character into two U+FFFD.
#[derive(Default)]
pub struct Utf8Carry {
    tail: Vec<u8>,
}

impl Utf8Carry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn push(&mut self, chunk: &[u8]) -> String {
        let mut bytes = std::mem::take(&mut self.tail);
        bytes.extend_from_slice(chunk);
        let valid = match std::str::from_utf8(&bytes) {
            Ok(text) => {
                self.tail.clear();
                return text.to_string();
            }
            Err(error) => error.valid_up_to(),
        };
        // A UTF-8 sequence is at most 4 bytes, so a longer bad tail is real
        // corruption rather than a split character; flush it instead of
        // carrying it forever.
        let tail = &bytes[valid..];
        if tail.len() > 3 {
            self.tail.clear();
            return String::from_utf8_lossy(&bytes).into_owned();
        }
        self.tail = tail.to_vec();
        String::from_utf8_lossy(&bytes[..valid]).into_owned()
    }
}

fn find(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

fn next_terminator(buf: &[u8]) -> Option<(usize, usize)> {
    let lf = find(buf, b"\n\n").map(|i| (i, 2));
    // `\r\n\r\n` never contains `\n\n`, so the two matches cannot overlap.
    let crlf = find(buf, b"\r\n\r\n").map(|i| (i, 4));
    match (lf, crlf) {
        (Some(a), Some(b)) => Some(if a.0 <= b.0 { a } else { b }),
        (a, b) => a.or(b),
    }
}

#[cfg(test)]
mod tests {
    use super::SseDecoder;

    #[test]
    fn a_split_cyrillic_char_survives() {
        let frame = b"data: {\"text\":\"\xd0\x9f\xd1\x80\xd0\xb8\xd0\xb2\xd0\xb5\xd1\x82\"}\n\n";
        for cut in 1..frame.len() {
            let mut d = SseDecoder::new();
            let mut frames = d.push(&frame[..cut]).unwrap();
            frames.extend(d.push(&frame[cut..]).unwrap());
            assert_eq!(frames.len(), 1, "cut at {cut}");
            assert!(frames[0].contains("Привет"), "cut at {cut}");
            assert!(!frames[0].contains('\u{fffd}'), "cut at {cut}");
        }
    }

    #[test]
    fn byte_at_a_time_delivery_works() {
        let frame = "data: {\"a\":\"Привет\"}\n\ndata: [DONE]\n\n".as_bytes();
        let mut d = SseDecoder::new();
        let mut frames = Vec::new();
        for byte in frame {
            frames.extend(d.push(&[*byte]).unwrap());
        }
        assert_eq!(
            frames,
            vec!["data: {\"a\":\"Привет\"}".to_string(), "data: [DONE]".to_string()]
        );
    }

    #[test]
    fn crlf_terminator_is_understood() {
        let mut d = SseDecoder::new();
        assert_eq!(
            d.push(b"data: one\r\n\r\ndata: two\r\n\r\n").unwrap(),
            vec!["data: one".to_string(), "data: two".to_string()]
        );
    }

    #[test]
    fn trailing_frame_without_terminator_is_kept() {
        let mut d = SseDecoder::new();
        assert!(d.push(b"data: tail").unwrap().is_empty());
        assert_eq!(d.finish().as_deref(), Some("data: tail"));
    }

    #[test]
    fn carry_rejoins_split_characters() {
        let text = "{\"a\":\"Привет\"}";
        let bytes = text.as_bytes();
        for cut in 1..bytes.len() {
            let mut c = super::Utf8Carry::new();
            let mut out = c.push(&bytes[..cut]);
            out.push_str(&c.push(&bytes[cut..]));
            assert_eq!(out, text, "cut at {cut}");
            assert!(!out.contains('\u{fffd}'), "cut at {cut}");
        }
    }

    #[test]
    fn carry_flushes_genuine_garbage() {
        let mut c = super::Utf8Carry::new();
        let out = c.push(&[0x41, 0xff, 0xfe, 0xfd, 0xfc]);
        assert!(out.starts_with('A'));
    }
}
