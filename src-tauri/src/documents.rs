//! Text extraction for document attachments (PDF, DOCX, ODT, XLSX, PPTX, EPUB, RTF).

use std::io::{Cursor, Read};

use base64::Engine as _;
use quick_xml::events::Event;
use quick_xml::Reader;
use serde::Serialize;

const MAX_FILE_BYTES: usize = 20 * 1024 * 1024;
const MAX_DOC_CHARS: usize = 200_000;
const MAX_UNPACKED_BYTES: usize = 120 * 1024 * 1024;
const MAX_ZIP_ENTRIES: usize = 4000;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtractedDocument {
    pub text: String,
    pub format: String,
    pub pages: Option<usize>,
    pub chars: usize,
    pub truncated: bool,
    pub warnings: Vec<String>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Format {
    Pdf,
    Docx,
    Odt,
    Xlsx,
    Pptx,
    Epub,
    Rtf,
}

impl Format {
    fn label(self) -> &'static str {
        match self {
            Format::Pdf => "pdf",
            Format::Docx => "docx",
            Format::Odt => "odt",
            Format::Xlsx => "xlsx",
            Format::Pptx => "pptx",
            Format::Epub => "epub",
            Format::Rtf => "rtf",
        }
    }
}

fn detect_format(name: &str, mime: &str) -> Option<Format> {
    let ext = name
        .rsplit('.')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    let by_ext = match ext.as_str() {
        "pdf" => Some(Format::Pdf),
        "docx" => Some(Format::Docx),
        "odt" => Some(Format::Odt),
        "xlsx" | "xlsm" => Some(Format::Xlsx),
        "pptx" => Some(Format::Pptx),
        "epub" => Some(Format::Epub),
        "rtf" => Some(Format::Rtf),
        _ => None,
    };
    if by_ext.is_some() {
        return by_ext;
    }
    match mime.to_ascii_lowercase().as_str() {
        "application/pdf" => Some(Format::Pdf),
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document" => {
            Some(Format::Docx)
        }
        "application/vnd.oasis.opendocument.text" => Some(Format::Odt),
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" => Some(Format::Xlsx),
        "application/vnd.openxmlformats-officedocument.presentationml.presentation" => {
            Some(Format::Pptx)
        }
        "application/epub+zip" => Some(Format::Epub),
        "application/rtf" | "text/rtf" => Some(Format::Rtf),
        _ => None,
    }
}

fn decode_payload(data: &str) -> Result<Vec<u8>, String> {
    let payload = match data.find(";base64,") {
        Some(index) => &data[index + 8..],
        None => data,
    };
    let payload = payload.trim();
    // Reject an oversized payload before allocating the decoded buffer:
    // 4 base64 chars carry 3 bytes, so `len * 3 / 4` is a safe upper bound.
    let estimated = payload.len().saturating_mul(3) / 4;
    if estimated > MAX_FILE_BYTES + 1024 {
        return Err(format!(
            "File is too large: {} MB maximum",
            MAX_FILE_BYTES / 1024 / 1024
        ));
    }
    base64::engine::general_purpose::STANDARD
        .decode(payload)
        .map_err(|error| format!("Invalid file data: {error}"))
}

pub fn extract(name: &str, mime: &str, data: &str) -> Result<ExtractedDocument, String> {
    let bytes = decode_payload(data)?;
    if bytes.len() > MAX_FILE_BYTES {
        return Err(format!(
            "File is too large: {} MB maximum",
            MAX_FILE_BYTES / 1024 / 1024
        ));
    }
    let format = detect_format(name, mime)
        .ok_or_else(|| "Unsupported document format".to_string())?;

    let (text, pages, mut warnings) = match format {
        Format::Pdf => extract_pdf(&bytes)?,
        Format::Docx => extract_docx(&bytes)?,
        Format::Odt => {
            let xml = read_zip_entry(&bytes, "content.xml")?;
            (
                xml_text(&xml, "p", &["p", "h"])?,
                None,
                Vec::new(),
            )
        }
        Format::Xlsx => extract_xlsx(&bytes)?,
        Format::Pptx => extract_pptx(&bytes)?,
        Format::Epub => extract_epub(&bytes)?,
        Format::Rtf => (
            rtf_to_text(&String::from_utf8_lossy(&bytes)),
            None,
            Vec::new(),
        ),
    };

    let mut text = normalize(&text);
    if text.is_empty() {
        warnings.push("empty".to_string());
    }
    let chars = text.chars().count();
    let mut truncated = false;
    if chars > MAX_DOC_CHARS {
        text = text.chars().take(MAX_DOC_CHARS).collect();
        truncated = true;
        warnings.push("truncated".to_string());
    }

    Ok(ExtractedDocument {
        chars: text.chars().count(),
        text,
        format: format.label().to_string(),
        pages,
        truncated,
        warnings,
    })
}

fn extract_pdf(bytes: &[u8]) -> Result<(String, Option<usize>, Vec<String>), String> {
    let pages = lopdf::Document::load_mem(bytes)
        .ok()
        .map(|document| document.get_pages().len());
    let text = pdf_extract::extract_text_from_mem(bytes)
        .map_err(|error| format!("Cannot read PDF: {error}"))?;
    let mut warnings = Vec::new();
    if text.trim().chars().count() < 40 {
        warnings.push("scanned".to_string());
    }
    Ok((text, pages, warnings))
}

fn extract_docx(bytes: &[u8]) -> Result<(String, Option<usize>, Vec<String>), String> {
    let xml = read_zip_entry(bytes, "word/document.xml")?;
    Ok((xml_text(&xml, "t", &["p"])?, None, Vec::new()))
}

fn extract_pptx(bytes: &[u8]) -> Result<(String, Option<usize>, Vec<String>), String> {
    let mut archive = open_zip(bytes)?;
    let mut slides: Vec<String> = archive
        .file_names()
        .filter(|name| {
            name.starts_with("ppt/slides/slide") && name.ends_with(".xml")
        })
        .map(str::to_string)
        .collect();
    slides.sort_by_key(|name| slide_number(name));
    if slides.is_empty() {
        return Err("No slides found in the presentation".to_string());
    }
    let mut text = String::new();
    for (index, name) in slides.iter().enumerate() {
        let xml = read_zip_entry_from(&mut archive, name)?;
        text.push_str(&format!("## Slide {}\n", index + 1));
        text.push_str(&xml_text(&xml, "t", &["p"])?);
        text.push('\n');
    }
    Ok((text, Some(slides.len()), Vec::new()))
}

fn slide_number(name: &str) -> u32 {
    name.rsplit('/')
        .next()
        .unwrap_or("")
        .trim_start_matches("slide")
        .trim_end_matches(".xml")
        .parse()
        .unwrap_or(0)
}

fn extract_xlsx(bytes: &[u8]) -> Result<(String, Option<usize>, Vec<String>), String> {
    use calamine::{open_workbook_from_rs, Data, Reader, Xlsx};

    // Xlsx is a zip too: run the same entry/size guards the other formats get,
    // otherwise a spreadsheet skips the zip-bomb limits entirely.
    let _ = open_zip(bytes)?;

    let mut workbook: Xlsx<Cursor<&[u8]>> = open_workbook_from_rs(Cursor::new(bytes))
        .map_err(|error| format!("Cannot read spreadsheet: {error}"))?;
    let names = workbook.sheet_names();
    let mut text = String::new();
    for name in &names {
        text.push_str(&format!("## {name}\n"));
        if let Ok(range) = workbook.worksheet_range(name) {
            for row in range.rows() {
                let cells: Vec<String> = row
                    .iter()
                    .map(|cell| match cell {
                        Data::Empty => String::new(),
                        other => other.to_string(),
                    })
                    .collect();
                let line = cells.join("\t").trim_end().to_string();
                if !line.is_empty() {
                    text.push_str(&line);
                    text.push('\n');
                }
            }
        }
        text.push('\n');
    }
    Ok((text, Some(names.len()), Vec::new()))
}

fn extract_epub(bytes: &[u8]) -> Result<(String, Option<usize>, Vec<String>), String> {
    let mut archive = open_zip(bytes)?;
    let mut documents: Vec<String> = archive
        .file_names()
        .filter(|name| {
            let lower = name.to_ascii_lowercase();
            lower.ends_with(".xhtml") || lower.ends_with(".html") || lower.ends_with(".htm")
        })
        .map(str::to_string)
        .collect();
    documents.sort();
    if documents.is_empty() {
        return Err("No text documents found in the EPUB".to_string());
    }
    let mut text = String::new();
    for name in &documents {
        let data = read_zip_entry_from(&mut archive, name)?;
        text.push_str(&html_to_text(&String::from_utf8_lossy(&data)));
        text.push_str("\n\n");
    }
    Ok((text, None, Vec::new()))
}

fn open_zip(bytes: &[u8]) -> Result<zip::ZipArchive<Cursor<&[u8]>>, String> {
    let mut archive = zip::ZipArchive::new(Cursor::new(bytes))
        .map_err(|error| format!("Cannot open the document archive: {error}"))?;
    if archive.len() > MAX_ZIP_ENTRIES {
        return Err("Document archive has too many entries".to_string());
    }
    let mut unpacked: u64 = 0;
    for index in 0..archive.len() {
        if let Ok(entry) = archive.by_index_raw(index) {
            unpacked += entry.size();
            if unpacked > MAX_UNPACKED_BYTES as u64 {
                return Err("Document archive expands to an unsafe size".to_string());
            }
        }
    }
    Ok(archive)
}

fn read_zip_entry(bytes: &[u8], name: &str) -> Result<Vec<u8>, String> {
    let mut archive = open_zip(bytes)?;
    read_zip_entry_from(&mut archive, name)
}

fn read_zip_entry_from(
    archive: &mut zip::ZipArchive<Cursor<&[u8]>>,
    name: &str,
) -> Result<Vec<u8>, String> {
    let entry = archive
        .by_name(name)
        .map_err(|_| format!("Missing part in the document: {name}"))?;
    let mut buffer = Vec::new();
    entry
        .take(MAX_UNPACKED_BYTES as u64)
        .read_to_end(&mut buffer)
        .map_err(|error| format!("Cannot read {name}: {error}"))?;
    Ok(buffer)
}

fn local_name(name: &[u8]) -> String {
    let raw = String::from_utf8_lossy(name);
    match raw.rsplit_once(':') {
        Some((_, local)) => local.to_string(),
        None => raw.to_string(),
    }
}

fn push_break(out: &mut String) {
    if !out.ends_with('\n') {
        out.push('\n');
    }
}

/// Collect text from XML where text lives in `text_tag` elements and
/// `block_tags` delimit paragraphs (OOXML and ODF).
fn xml_text(xml: &[u8], text_tag: &str, block_tags: &[&str]) -> Result<String, String> {
    let mut reader = Reader::from_reader(xml);
    reader.config_mut().trim_text(false);
    let mut buffer = Vec::new();
    let mut out = String::new();
    let mut capture: usize = 0;

    loop {
        match reader.read_event_into(&mut buffer) {
            Ok(Event::Start(event)) => {
                let tag = local_name(event.name().as_ref());
                if tag == text_tag {
                    capture += 1;
                } else if block_tags.contains(&tag.as_str()) {
                    push_break(&mut out);
                } else if tag == "tab" {
                    out.push('\t');
                } else if tag == "br" || tag == "cr" || tag == "line-break" {
                    out.push('\n');
                }
            }
            Ok(Event::Empty(event)) => {
                let tag = local_name(event.name().as_ref());
                if tag == "tab" {
                    out.push('\t');
                } else if tag == "br" || tag == "cr" || tag == "line-break" {
                    out.push('\n');
                } else if tag == "s" {
                    out.push(' ');
                }
            }
            Ok(Event::End(event)) => {
                let tag = local_name(event.name().as_ref());
                if tag == text_tag {
                    capture = capture.saturating_sub(1);
                } else if block_tags.contains(&tag.as_str()) {
                    push_break(&mut out);
                }
            }
            Ok(Event::Text(text)) => {
                if capture > 0 {
                    let value = text
                        .unescape()
                        .map_err(|error| format!("Broken XML in the document: {error}"))?;
                    out.push_str(&value);
                }
            }
            Ok(Event::CData(text)) => {
                if capture > 0 {
                    out.push_str(&String::from_utf8_lossy(&text));
                }
            }
            Ok(Event::Eof) => break,
            Err(error) => return Err(format!("Broken XML in the document: {error}")),
            _ => {}
        }
        buffer.clear();
    }
    Ok(out)
}

pub fn html_to_text(html: &str) -> String {
    use scraper::{Html, Selector};

    let document = Html::parse_document(html);
    let mut out = String::new();
    if let Ok(selector) = Selector::parse(
        "p, h1, h2, h3, h4, h5, h6, li, blockquote, pre, td, th, figcaption",
    ) {
        for element in document.select(&selector) {
            let value = element
                .text()
                .collect::<Vec<_>>()
                .join(" ")
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ");
            if !value.is_empty() {
                out.push_str(&value);
                out.push('\n');
            }
        }
    }
    if out.trim().is_empty() {
        if let Ok(selector) = Selector::parse("body") {
            if let Some(body) = document.select(&selector).next() {
                out = body
                    .text()
                    .collect::<Vec<_>>()
                    .join(" ")
                    .split_whitespace()
                    .collect::<Vec<_>>()
                    .join(" ");
            }
        }
    }
    out
}

fn rtf_to_text(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = String::new();
    let mut skip_stack: Vec<bool> = vec![false];
    let mut unicode_skip = 1usize;
    let mut pending_skip = 0usize;
    let mut index = 0;

    while index < bytes.len() {
        let byte = bytes[index];
        if byte == b'{' {
            skip_stack.push(*skip_stack.last().unwrap_or(&false));
            index += 1;
        } else if byte == b'}' {
            if skip_stack.len() > 1 {
                skip_stack.pop();
            }
            index += 1;
        } else if byte == b'\\' {
            index += 1;
            if index >= bytes.len() {
                break;
            }
            let control = bytes[index];
            if control == b'\'' {
                if index + 2 < bytes.len() {
                    let hex = std::str::from_utf8(&bytes[index + 1..index + 3]).unwrap_or("");
                    if let Ok(value) = u8::from_str_radix(hex, 16) {
                        if !*skip_stack.last().unwrap_or(&false) {
                            out.push(value as char);
                        }
                    }
                    index += 3;
                } else {
                    index += 1;
                }
            } else if control == b'\\' || control == b'{' || control == b'}' {
                if !*skip_stack.last().unwrap_or(&false) {
                    out.push(control as char);
                }
                index += 1;
            } else if control == b'\n' || control == b'\r' {
                if !*skip_stack.last().unwrap_or(&false) {
                    out.push('\n');
                }
                index += 1;
            } else if control == b'*' {
                if let Some(last) = skip_stack.last_mut() {
                    *last = true;
                }
                index += 1;
            } else if control.is_ascii_alphabetic() {
                let start = index;
                while index < bytes.len() && bytes[index].is_ascii_alphabetic() {
                    index += 1;
                }
                let word = std::str::from_utf8(&bytes[start..index]).unwrap_or("");
                let mut negative = false;
                if index < bytes.len() && (bytes[index] == b'-' || bytes[index] == b'+') {
                    negative = bytes[index] == b'-';
                    index += 1;
                }
                let digits_start = index;
                while index < bytes.len() && bytes[index].is_ascii_digit() {
                    index += 1;
                }
                let value: i32 = if index > digits_start {
                    std::str::from_utf8(&bytes[digits_start..index])
                        .ok()
                        .and_then(|raw| raw.parse().ok())
                        .unwrap_or(0)
                } else {
                    0
                };
                let has_value = index > digits_start;
                let signed = if negative { -value } else { value };
                if index < bytes.len() && bytes[index] == b' ' {
                    index += 1;
                }

                let skip = *skip_stack.last().unwrap_or(&false);
                match word {
                    "par" | "line" | "sect" | "page" | "row" => {
                        if !skip {
                            out.push('\n');
                        }
                    }
                    "tab" | "cell" => {
                        if !skip {
                            out.push('\t');
                        }
                    }
                    "u" if has_value => {
                        if !skip {
                            let signed_code = signed;
                            let code = if signed_code < 0 {
                                (signed_code + 65536) as u32
                            } else {
                                signed_code as u32
                            };
                            if let Some(character) = char::from_u32(code) {
                                out.push(character);
                            }
                        }
                        pending_skip = unicode_skip;
                    }
                    "uc" if has_value => {
                        unicode_skip = signed.max(0) as usize;
                    }
                    "fonttbl" | "colortbl" | "stylesheet" | "info" | "pict" | "object"
                    | "header" | "footer" | "footnote" | "annotation" => {
                        if let Some(last) = skip_stack.last_mut() {
                            *last = true;
                        }
                    }
                    _ => {}
                }
            } else {
                index += 1;
            }
        } else if *skip_stack.last().unwrap_or(&false) {
            index += 1;
        } else if pending_skip > 0 {
            pending_skip -= 1;
            index += 1;
        } else {
            out.push(byte as char);
            index += 1;
        }
    }
    out
}

fn normalize(text: &str) -> String {
    let unified = text.replace("\r\n", "\n").replace('\r', "\n");
    let mut out = String::with_capacity(unified.len());
    let mut blanks = 0;
    for line in unified.lines() {
        let trimmed = line.trim_end();
        if trimmed.trim().is_empty() {
            blanks += 1;
            if blanks > 2 {
                continue;
            }
        } else {
            blanks = 0;
        }
        out.push_str(trimmed);
        out.push('\n');
    }
    out.trim().to_string()
}
