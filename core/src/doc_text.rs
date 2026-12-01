//! Plain text out of a plan document, read on this machine. Table rows stay recognizable: cells are
//! joined by " | " and each row is one line, because a plan's schedule usually lives in a table.
use quick_xml::events::Event;
use std::io::Read;

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum DocKind {
    Pdf,
    Hwpx,
    /// Legacy binary 한글 file; recognized only to say how to convert it.
    Hwp,
}

impl DocKind {
    pub fn of(filename: &str) -> Option<Self> {
        match filename.rsplit_once('.')?.1.to_ascii_lowercase().as_str() {
            "pdf" => Some(DocKind::Pdf),
            "hwpx" => Some(DocKind::Hwpx),
            "hwp" => Some(DocKind::Hwp),
            _ => None,
        }
    }

    pub fn mime(self) -> &'static str {
        match self {
            DocKind::Pdf => "application/pdf",
            DocKind::Hwpx => "application/hwp+zip",
            DocKind::Hwp => "application/x-hwp",
        }
    }
}

/// Why no text came out; the text is shown to the user as is.
#[derive(Debug, PartialEq)]
pub enum Refusal {
    /// A kind of file this never reads.
    Unsupported(&'static str),
    /// The right kind of file, but nothing readable in it.
    Unreadable(&'static str),
}

pub const HWP_UNSUPPORTED: &str = "한글(.hwp) 파일은 아직 읽지 못합니다. 한글에서 다른 이름으로 저장 → HWPX 또는 PDF로 저장해 넣어 주세요.";
pub const OTHER_UNSUPPORTED: &str = "PDF, HWPX 문서만 읽을 수 있습니다.";
pub const NO_TEXT: &str = "글자를 읽을 수 없는 문서입니다(스캔본일 수 있음).";
const BROKEN: &str = "문서를 열 수 없습니다. 파일이 손상되었거나 암호가 걸려 있을 수 있습니다.";

pub fn extract(filename: &str, bytes: &[u8]) -> Result<String, Refusal> {
    let text = match DocKind::of(filename) {
        Some(DocKind::Hwpx) => hwpx(bytes).ok_or(Refusal::Unreadable(BROKEN))?,
        // pdf-extract panics on some malformed files; a bad upload must not take the server down.
        Some(DocKind::Pdf) => std::panic::catch_unwind(|| pdf_extract::extract_text_from_mem(bytes))
            .ok()
            .and_then(Result::ok)
            .ok_or(Refusal::Unreadable(BROKEN))?,
        Some(DocKind::Hwp) => return Err(Refusal::Unsupported(HWP_UNSUPPORTED)),
        None => return Err(Refusal::Unsupported(OTHER_UNSUPPORTED)),
    };
    let lines: Vec<&str> = text.lines().map(str::trim_end).filter(|l| !l.trim().is_empty()).collect();
    match lines.is_empty() {
        true => Err(Refusal::Unreadable(NO_TEXT)),
        false => Ok(lines.join("\n")),
    }
}

/// The first `max` characters, and whether anything was cut.
pub fn clip(text: &str, max: usize) -> (&str, bool) {
    match text.char_indices().nth(max) {
        Some((at, _)) => (&text[..at], true),
        None => (text, false),
    }
}

/// `Contents/section0.xml`, `section1.xml`, … in numeric order, as one text.
fn hwpx(bytes: &[u8]) -> Option<String> {
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).ok()?;
    let mut sections: Vec<(u32, String)> = zip
        .file_names()
        .filter_map(|n| Some((n.strip_prefix("Contents/section")?.strip_suffix(".xml")?.parse().ok()?, n.to_string())))
        .collect();
    if sections.is_empty() {
        return None;
    }
    sections.sort();
    let mut out = String::new();
    for (_, name) in sections {
        let mut xml = String::new();
        zip.by_name(&name).ok()?.read_to_string(&mut xml).ok()?;
        section_text(&xml, &mut out)?;
    }
    Some(out)
}

/// Text of `hp:t` runs. A paragraph ends a line, except inside a table cell where it is a space; a cell
/// ends with " | " and a row ends a line.
fn section_text(xml: &str, out: &mut String) -> Option<()> {
    let mut reader = quick_xml::Reader::from_str(xml);
    let mut line = String::new();
    let (mut in_text, mut cells) = (0usize, 0usize);
    let flush = |line: &mut String, out: &mut String| {
        let l = line.trim();
        if !l.is_empty() {
            out.push_str(l);
            out.push('\n');
        }
        line.clear();
    };
    let space = |line: &mut String| {
        if !line.is_empty() && !line.ends_with(' ') {
            line.push(' ');
        }
    };
    loop {
        match reader.read_event().ok()? {
            Event::Start(e) => match e.local_name().as_ref() {
                "t" => in_text += 1,
                "tc" => cells += 1,
                "tbl" if cells == 0 => flush(&mut line, out),
                _ => {}
            },
            Event::End(e) => match e.local_name().as_ref() {
                "t" => in_text = in_text.saturating_sub(1),
                "p" if cells > 0 => space(&mut line),
                "p" => flush(&mut line, out),
                "tc" => {
                    cells = cells.saturating_sub(1);
                    line.truncate(line.trim_end().len());
                    line.push_str(" | ");
                }
                "tr" => {
                    line.truncate(line.trim_end().trim_end_matches('|').trim_end().len());
                    // A table nested in a cell keeps its rows on the outer row's line.
                    if cells > 0 {
                        line.push_str(" / ");
                    } else {
                        flush(&mut line, out);
                    }
                }
                _ => {}
            },
            Event::Empty(e) if in_text > 0 && matches!(e.local_name().as_ref(), "tab" | "lineBreak") => space(&mut line),
            Event::Text(t) if in_text > 0 => line.push_str(&t.xml10_content()),
            Event::GeneralRef(r) if in_text > 0 => match r.resolve_char_ref().ok()? {
                Some(c) => line.push(c),
                None => line.push_str(quick_xml::escape::resolve_predefined_entity(&r.xml10_content()).unwrap_or_default()),
            },
            Event::Eof => break,
            _ => {}
        }
    }
    flush(&mut line, out);
    Some(())
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::io::Write;

    /// A minimal HWPX: the given section bodies as `Contents/section{i}.xml`, deflated like 한글 does.
    pub fn hwpx_of(sections: &[&str]) -> Vec<u8> {
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        zip.start_file("mimetype", opts).unwrap();
        zip.write_all(b"application/hwp+zip").unwrap();
        // Written out of order on purpose: section10 must come after section2.
        for (i, body) in sections.iter().enumerate().rev() {
            zip.start_file(format!("Contents/section{i}.xml"), opts).unwrap();
            let xml = format!(r#"<?xml version="1.0" encoding="UTF-8"?><hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph">{body}</hs:sec>"#);
            zip.write_all(xml.as_bytes()).unwrap();
        }
        zip.finish().unwrap().into_inner()
    }

    pub fn para(text: &str) -> String {
        format!(r#"<hp:p><hp:run><hp:t>{text}</hp:t></hp:run></hp:p>"#)
    }

    /// A table inside a paragraph, as 한글 writes it; each cell holds one paragraph per `\n`.
    pub fn table(rows: &[&[&str]]) -> String {
        let cell = |c: &str| format!("<hp:tc><hp:subList>{}</hp:subList></hp:tc>", c.split('\n').map(para).collect::<String>());
        let rows: String = rows.iter().map(|r| format!("<hp:tr>{}</hp:tr>", r.iter().map(|c| cell(c)).collect::<String>())).collect();
        format!("<hp:p><hp:run><hp:tbl>{rows}</hp:tbl></hp:run></hp:p>")
    }

    /// A one-page PDF showing `text` in Helvetica, with a correct xref table.
    fn pdf_of(text: &str) -> Vec<u8> {
        let stream = format!("BT /F1 12 Tf 72 720 Td ({text}) Tj ET");
        let objects = [
            "<< /Type /Catalog /Pages 2 0 R >>".to_string(),
            "<< /Type /Pages /Kids [3 0 R] /Count 1 >>".into(),
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>".into(),
            format!("<< /Length {} >>\nstream\n{stream}\nendstream", stream.len()),
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".into(),
        ];
        let mut pdf = b"%PDF-1.4\n".to_vec();
        let mut offsets = Vec::new();
        for (i, o) in objects.iter().enumerate() {
            offsets.push(pdf.len());
            pdf.extend(format!("{} 0 obj\n{o}\nendobj\n", i + 1).as_bytes());
        }
        let xref = pdf.len();
        pdf.extend(format!("xref\n0 {}\n0000000000 65535 f \n", objects.len() + 1).as_bytes());
        for o in offsets {
            pdf.extend(format!("{o:010} 00000 n \n").as_bytes());
        }
        pdf.extend(format!("trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n", objects.len() + 1).as_bytes());
        pdf
    }

    #[test]
    fn hwpx_keeps_paragraphs_and_table_rows_in_reading_order() {
        let first = format!(
            "{}{}{}",
            para("2026년 AX브릿지 &amp; 운영 계획"),
            table(&[&["항목", "일정", "내용"], &["예산 계획서 제출", "26.08.31.(월)까지", "· 계획서\n· 신청서 제출"]]),
            para("기타내용")
        );
        let sections: Vec<String> = std::iter::once(first).chain((1..=10).map(|i| para(&format!("구역 {i}")))).collect();
        let doc = hwpx_of(&sections.iter().map(String::as_str).collect::<Vec<_>>());
        let text = extract("계획.HWPX", &doc).unwrap();
        let lines: Vec<&str> = text.lines().collect();
        assert_eq!(lines[..4], ["2026년 AX브릿지 & 운영 계획", "항목 | 일정 | 내용", "예산 계획서 제출 | 26.08.31.(월)까지 | · 계획서 · 신청서 제출", "기타내용"]);
        assert_eq!(lines[4..], ["구역 1", "구역 2", "구역 3", "구역 4", "구역 5", "구역 6", "구역 7", "구역 8", "구역 9", "구역 10"], "sections in numeric order");
    }

    #[test]
    fn a_pdf_text_layer_is_read() {
        // ASCII only: a generated PDF with a Korean font would need an embedded CID font and ToUnicode map.
        let text = extract("plan.pdf", &pdf_of("Plan due 2026-08-31")).unwrap();
        assert!(text.contains("Plan due 2026-08-31"), "{text:?}");
    }

    #[test]
    fn unreadable_documents_are_refused_with_a_reason() {
        assert_eq!(extract("계획.hwp", b"\xd0\xcf\x11\xe0"), Err(Refusal::Unsupported(HWP_UNSUPPORTED)));
        assert_eq!(extract("계획.docx", b"PK"), Err(Refusal::Unsupported(OTHER_UNSUPPORTED)));
        assert_eq!(extract("scan.pdf", &pdf_of("")), Err(Refusal::Unreadable(NO_TEXT)), "no text layer");
        assert_eq!(extract("blank.hwpx", &hwpx_of(&["<hp:p><hp:run><hp:t> </hp:t></hp:run></hp:p>"])), Err(Refusal::Unreadable(NO_TEXT)));
        for (name, bytes) in [("x.pdf", b"not a pdf".as_slice()), ("x.hwpx", b"PK\x03\x04broken"), ("x.hwpx", &hwpx_of(&[])[..])] {
            assert!(matches!(extract(name, bytes), Err(Refusal::Unreadable(m)) if m != NO_TEXT), "{name}");
        }
    }

    #[test]
    fn clipping_counts_characters_not_bytes() {
        assert_eq!(clip("가나다라", 2), ("가나", true));
        assert_eq!(clip("가나", 2), ("가나", false));
    }
}
