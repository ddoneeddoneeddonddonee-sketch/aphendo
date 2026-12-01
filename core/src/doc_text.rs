//! Plain text out of a plan document, read on this machine. Table rows stay recognizable: cells are
//! joined by " | " and each row is one line, because a plan's schedule usually lives in a table.
use quick_xml::events::Event;
use std::io::Read;

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum DocKind {
    Pdf,
    Hwpx,
    /// HWP 5.0, the binary 한글 format.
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

pub const OTHER_UNSUPPORTED: &str = "PDF, HWP, HWPX 문서만 읽을 수 있습니다.";
pub const NO_TEXT: &str = "글자를 읽을 수 없는 문서입니다(스캔본일 수 있음).";
const BROKEN: &str = "문서를 열 수 없습니다. 파일이 손상되었거나 암호가 걸려 있을 수 있습니다.";
pub const HWP_ENCRYPTED: &str = "암호가 걸린 한글 문서는 읽지 못합니다.";
pub const HWP_DISTRIBUTION: &str = "배포용 한글 문서는 읽지 못합니다. 한글에서 다른 이름으로 저장해 넣어 주세요.";

pub fn extract(filename: &str, bytes: &[u8]) -> Result<String, Refusal> {
    let text = match DocKind::of(filename) {
        Some(DocKind::Hwpx) => hwpx(bytes).ok_or(Refusal::Unreadable(BROKEN))?,
        // pdf-extract panics on some malformed files; a bad upload must not take the server down.
        Some(DocKind::Pdf) => std::panic::catch_unwind(|| pdf_extract::extract_text_from_mem(bytes))
            .ok()
            .and_then(Result::ok)
            .ok_or(Refusal::Unreadable(BROKEN))?,
        // The CFB reader is third-party code fed untrusted bytes; contain any panic like the PDF path.
        Some(DocKind::Hwp) => std::panic::catch_unwind(|| hwp(bytes)).unwrap_or(Err(Refusal::Unreadable(BROKEN)))?,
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

/// `BodyText/Section0`, `Section1`, … of an HWP 5.0 compound file, in numeric order, as one text.
fn hwp(bytes: &[u8]) -> Result<String, Refusal> {
    let mut cfb = cfb::CompoundFile::open(std::io::Cursor::new(bytes)).map_err(broken)?;
    let mut header = [0u8; 40];
    cfb.open_stream("/FileHeader").and_then(|mut s| s.read_exact(&mut header)).map_err(broken)?;
    if !header.starts_with(b"HWP Document File") {
        return Err(broken(()));
    }
    // FileHeader properties: bit 0 compressed, bit 1 password, bit 2 distribution document.
    let props = u32::from_le_bytes([header[36], header[37], header[38], header[39]]);
    if props & 0b10 != 0 {
        return Err(Refusal::Unreadable(HWP_ENCRYPTED));
    }
    if props & 0b100 != 0 || cfb.exists("/ViewText") {
        return Err(Refusal::Unreadable(HWP_DISTRIBUTION));
    }
    let mut sections: Vec<(u32, String)> = cfb
        .read_storage("/BodyText")
        .map_err(broken)?
        .filter_map(|e| Some((e.name().strip_prefix("Section")?.parse().ok()?, e.path().to_string_lossy().into_owned())))
        .collect();
    if sections.is_empty() {
        return Err(broken(()));
    }
    sections.sort();
    let mut out = String::new();
    for (_, path) in sections {
        let stream = cfb.open_stream(&path).map_err(broken)?;
        let mut body = Vec::new();
        // An inflated section past this is a decompression bomb, not a plan; the text sent is clipped far below it anyway.
        let read = match props & 1 != 0 {
            true => flate2::read::DeflateDecoder::new(stream).take(MAX_SECTION_BYTES).read_to_end(&mut body),
            false => stream.take(MAX_SECTION_BYTES).read_to_end(&mut body),
        };
        read.map_err(broken)?;
        records_text(&records(&body), &mut out);
    }
    Ok(out)
}

fn broken<E>(_: E) -> Refusal {
    Refusal::Unreadable(BROKEN)
}

const MAX_SECTION_BYTES: u64 = 64 << 20;

const HWPTAG_PARA_TEXT: u16 = 0x10 + 51;
const HWPTAG_CTRL_HEADER: u16 = 0x10 + 55;
const HWPTAG_LIST_HEADER: u16 = 0x10 + 56;
const HWPTAG_TABLE: u16 = 0x10 + 61;
/// The control id `tbl ` as a little-endian u32 puts its bytes on disk reversed.
const CTRL_TABLE: &[u8; 4] = b" lbt";

#[derive(Debug, PartialEq)]
struct Record<'a> {
    tag: u16,
    level: u16,
    data: &'a [u8],
}

/// The records of a section stream. A truncated last record ends the list rather than the document.
fn records(mut body: &[u8]) -> Vec<Record<'_>> {
    let mut out = Vec::new();
    while let Some((head, rest)) = body.split_first_chunk::<4>() {
        let head = u32::from_le_bytes(*head);
        let (tag, level) = ((head & 0x3ff) as u16, ((head >> 10) & 0x3ff) as u16);
        let (size, rest) = match head >> 20 {
            0xfff => match rest.split_first_chunk::<4>() {
                Some((size, rest)) => (u32::from_le_bytes(*size) as usize, rest),
                None => break,
            },
            size => (size as usize, rest),
        };
        let Some((data, rest)) = rest.split_at_checked(size) else { break };
        out.push(Record { tag, level, data });
        body = rest;
    }
    out
}

/// The visible text of a `PARA_TEXT` payload (UTF-16LE). Codes below 32 are controls: "char" controls take
/// one unit, "inline" and "extended" controls take eight (the code, six units of payload, the code again).
fn para_text(data: &[u8]) -> String {
    let units: Vec<u16> = data.as_chunks::<2>().0.iter().map(|c| u16::from_le_bytes(*c)).collect();
    let mut kept = Vec::with_capacity(units.len());
    let mut i = 0;
    while let Some(&u) = units.get(i) {
        i += match u {
            32.. => {
                kept.push(u);
                1
            }
            // Line break, 묶음 빈칸, 고정폭 빈칸.
            10 | 30 | 31 => {
                kept.push(b' ' as u16);
                1
            }
            24 => {
                kept.push(b'-' as u16);
                1
            }
            0 | 13 | 25..=29 => 1,
            9 => {
                kept.push(b' ' as u16);
                8
            }
            _ => 8,
        };
    }
    char::decode_utf16(kept).map(|c| c.unwrap_or(char::REPLACEMENT_CHARACTER)).collect()
}

/// An open table: the level of its `tbl ` control header, its column count, and the row of the current cell.
struct Table {
    level: u16,
    cols: u16,
    cells: u16,
    row: Option<u16>,
}

/// Same lines as the HWPX path: a paragraph ends a line, except inside a table cell where it is a space; cells
/// are joined by " | ", a row ends a line, and a nested table's rows are joined by " / " on the outer row's line.
/// A table's records sit below its control header's level, so the first record back at that level closes it.
fn records_text(records: &[Record], out: &mut String) {
    let mut line = String::new();
    let mut tables: Vec<Table> = Vec::new();
    let flush = |line: &mut String, out: &mut String| {
        let l = line.trim();
        if !l.is_empty() {
            out.push_str(l);
            out.push('\n');
        }
        line.clear();
    };
    let end_cell = |line: &mut String| {
        line.truncate(line.trim_end().len());
        line.push_str(" | ");
    };
    let end_row = |line: &mut String, out: &mut String, nested: bool| {
        line.truncate(line.trim_end().trim_end_matches('|').trim_end().len());
        match nested {
            true => line.push_str(" / "),
            false => flush(line, out),
        }
    };
    let close = |tables: &mut Vec<Table>, line: &mut String, out: &mut String| {
        if tables.pop().is_some_and(|t| t.row.is_some()) {
            end_cell(line);
            end_row(line, out, !tables.is_empty());
        }
    };
    for r in records {
        while tables.last().is_some_and(|t| r.level <= t.level) {
            close(&mut tables, &mut line, out);
        }
        match r.tag {
            HWPTAG_CTRL_HEADER if r.data.starts_with(CTRL_TABLE) => {
                if tables.is_empty() {
                    flush(&mut line, out);
                }
                tables.push(Table { level: r.level, cols: 0, cells: 0, row: None });
            }
            HWPTAG_TABLE => {
                if let (Some(t), Some(cols)) = (tables.last_mut(), u16_at(r.data, 6)) {
                    t.cols = cols;
                }
            }
            HWPTAG_LIST_HEADER if tables.last().is_some_and(|t| r.level == t.level + 1) => {
                let nested = tables.len() > 1;
                let t = tables.last_mut().expect("checked above");
                // A cell's list header carries its row address after the 8-byte list header; without it, count columns.
                let row = u16_at(r.data, 10).unwrap_or(t.cells.checked_div(t.cols).unwrap_or(0));
                t.cells += 1;
                if let Some(prev) = t.row.replace(row) {
                    end_cell(&mut line);
                    if prev != row {
                        end_row(&mut line, out, nested);
                    }
                }
            }
            HWPTAG_PARA_TEXT => {
                line.push_str(&para_text(r.data));
                match tables.is_empty() {
                    true => flush(&mut line, out),
                    false if !line.ends_with(' ') => line.push(' '),
                    false => {}
                }
            }
            _ => {}
        }
    }
    while !tables.is_empty() {
        close(&mut tables, &mut line, out);
    }
    flush(&mut line, out);
}

fn u16_at(data: &[u8], at: usize) -> Option<u16> {
    Some(u16::from_le_bytes(*data.get(at..)?.first_chunk::<2>()?))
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
        assert_eq!(extract("계획.docx", b"PK"), Err(Refusal::Unsupported(OTHER_UNSUPPORTED)));
        assert_eq!(extract("scan.pdf", &pdf_of("")), Err(Refusal::Unreadable(NO_TEXT)), "no text layer");
        assert_eq!(extract("blank.hwpx", &hwpx_of(&["<hp:p><hp:run><hp:t> </hp:t></hp:run></hp:p>"])), Err(Refusal::Unreadable(NO_TEXT)));
        for (name, bytes) in [("x.pdf", b"not a pdf".as_slice()), ("x.hwpx", b"PK\x03\x04broken"), ("x.hwpx", &hwpx_of(&[])[..]), ("x.hwp", b"\xd0\xcf\x11\xe0")] {
            assert!(matches!(extract(name, bytes), Err(Refusal::Unreadable(m)) if m != NO_TEXT), "{name}");
        }
    }

    /// One HWP record: the 32-bit header (tag, level, size) and its payload, with the long form past 0xffe bytes.
    fn rec(tag: u16, level: u16, data: &[u8]) -> Vec<u8> {
        let head = |size: u32| (tag as u32 | (level as u32) << 10 | size << 20).to_le_bytes();
        let mut out = match data.len() {
            n @ 0..0xfff => head(n as u32).to_vec(),
            n => [head(0xfff), (n as u32).to_le_bytes()].concat(),
        };
        out.extend(data);
        out
    }

    fn utf16(s: &str) -> Vec<u8> {
        s.encode_utf16().flat_map(u16::to_le_bytes).collect()
    }

    /// A paragraph at `level` whose text is `s` followed by the paragraph-end control.
    fn para_rec(level: u16, s: &str) -> Vec<u8> {
        [rec(66, level, &[]), rec(HWPTAG_PARA_TEXT, level + 1, &[utf16(s), utf16("\r")].concat())].concat()
    }

    /// A table control inside a paragraph at `level`, as 한글 writes it: the paragraph's text holds the extended
    /// control 11, then the `tbl ` header, the TABLE record, and per cell a LIST_HEADER with its address and the
    /// cell's paragraphs, all one level below the header.
    fn table_rec(level: u16, rows: &[&[&str]]) -> Vec<u8> {
        let ctrl: Vec<u8> = [11u16, 0x6c74, 0x2062, 0, 0, 0, 0, 11].into_iter().flat_map(u16::to_le_bytes).collect();
        let mut out = [rec(66, level, &[]), rec(HWPTAG_PARA_TEXT, level + 1, &[ctrl, utf16("\r")].concat())].concat();
        out.extend(rec(HWPTAG_CTRL_HEADER, level + 1, b" lbt\0\0\0\0"));
        let cols = rows.iter().map(|r| r.len()).max().unwrap_or(0) as u16;
        out.extend(rec(HWPTAG_TABLE, level + 2, &[0u32.to_le_bytes().as_slice(), &(rows.len() as u16).to_le_bytes(), &cols.to_le_bytes()].concat()));
        for (r, row) in rows.iter().enumerate() {
            for (c, cell) in row.iter().enumerate() {
                let addr = [c as u16, r as u16, 1, 1].map(u16::to_le_bytes).concat();
                out.extend(rec(HWPTAG_LIST_HEADER, level + 2, &[vec![0u8; 8], addr].concat()));
                for p in cell.split('\n') {
                    out.extend(match p.strip_prefix("TABLE:") {
                        Some(inner) => table_rec(level + 2, &inner.split(';').map(|r| r.split(',').collect::<Vec<_>>()).collect::<Vec<_>>().iter().map(Vec::as_slice).collect::<Vec<_>>()),
                        None => para_rec(level + 2, p),
                    });
                }
            }
        }
        out
    }

    /// An HWP 5.0 compound file with the given section streams, raw-deflated when `props` says compressed.
    fn hwp_of(props: u32, sections: &[Vec<u8>], extra: &[&str]) -> Vec<u8> {
        let mut cfb = cfb::CompoundFile::create(std::io::Cursor::new(Vec::new())).unwrap();
        let mut header = [0u8; 256];
        header[..17].copy_from_slice(b"HWP Document File");
        header[32..36].copy_from_slice(&0x0501_0000u32.to_le_bytes());
        header[36..40].copy_from_slice(&props.to_le_bytes());
        cfb.create_stream("/FileHeader").unwrap().write_all(&header).unwrap();
        cfb.create_storage("/BodyText").unwrap();
        // Written out of order on purpose: Section10 must come after Section2.
        for (i, body) in sections.iter().enumerate().rev() {
            let body = match props & 1 {
                1 => {
                    let mut z = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
                    z.write_all(body).unwrap();
                    z.finish().unwrap()
                }
                _ => body.clone(),
            };
            cfb.create_stream(format!("/BodyText/Section{i}")).unwrap().write_all(&body).unwrap();
        }
        for storage in extra {
            cfb.create_storage(storage).unwrap();
        }
        cfb.flush().unwrap();
        cfb.into_inner().into_inner()
    }

    #[test]
    fn records_split_on_their_headers_including_the_long_size_form() {
        let long = vec![7u8; 5000];
        let body = [rec(66, 0, &[]), rec(HWPTAG_PARA_TEXT, 1, &long), rec(HWPTAG_TABLE, 1023, b"ab")].concat();
        assert_eq!(records(&body), [Record { tag: 66, level: 0, data: &[] }, Record { tag: HWPTAG_PARA_TEXT, level: 1, data: &long }, Record { tag: HWPTAG_TABLE, level: 1023, data: b"ab" }]);
        assert_eq!(records(&body[..body.len() - 1]).len(), 2, "a truncated record is dropped, the ones before it kept");
        assert_eq!(records(&rec(66, 0, &long)[..6]), [], "a long-form header cut inside its size");
    }

    #[test]
    fn paragraph_text_drops_controls_by_their_width() {
        let units = |u: &[u16]| u.iter().flat_map(|u| u.to_le_bytes()).collect::<Vec<_>>();
        // Extended control 11 (a table) with a payload that would read as "ABCDEF" if its width were wrong.
        let table = units(&[11, 0x41, 0x42, 0x43, 0x44, 0x45, 0x46, 11]);
        let tab = units(&[9, 0x47, 0x48, 0x49, 0x4a, 0x4b, 0x4c, 9]);
        let data = [utf16("일정"), table, utf16("표"), tab, utf16("탭"), units(&[10]), utf16("줄"), units(&[30, 24, 0]), utf16("끝😀"), units(&[13])].concat();
        assert_eq!(para_text(&data), "일정표 탭 줄 -끝😀");
        assert_eq!(para_text(&units(&[2, 1, 2, 3])), "", "a control cut short by the record end");
    }

    #[test]
    fn hwp_tables_come_out_as_rows_like_hwpx() {
        let section = [
            para_rec(0, "2026년 AX브릿지 운영 계획"),
            table_rec(0, &[&["항목", "일정", "내용"], &["예산 계획서 제출", "26.08.31.(월)까지", "· 계획서\n· 신청서 제출"]]),
            para_rec(0, "기타내용"),
            table_rec(0, &[&["바깥", "TABLE:a,b;c,d"], &["다음 행", ""]]),
            para_rec(0, "끝"),
        ]
        .concat();
        let doc = hwp_of(1, &[section], &[]);
        assert_eq!(
            extract("계획.HWP", &doc).unwrap(),
            "2026년 AX브릿지 운영 계획\n항목 | 일정 | 내용\n예산 계획서 제출 | 26.08.31.(월)까지 | · 계획서 · 신청서 제출\n기타내용\n바깥 | a | b / c | d /\n다음 행 |\n끝"
        );
    }

    #[test]
    fn hwp_sections_are_read_in_numeric_order_compressed_or_not() {
        let sections: Vec<Vec<u8>> = (0..=10).map(|i| para_rec(0, &format!("구역 {i}"))).collect();
        let expected = (0..=10).map(|i| format!("구역 {i}")).collect::<Vec<_>>().join("\n");
        assert_eq!(extract("a.hwp", &hwp_of(1, &sections, &[])).unwrap(), expected);
        assert_eq!(extract("a.hwp", &hwp_of(0, &sections, &[])).unwrap(), expected);
    }

    #[test]
    fn hwp_that_cannot_be_read_says_why() {
        let body = vec![para_rec(0, "비밀")];
        assert_eq!(extract("a.hwp", &hwp_of(0b11, &body, &[])), Err(Refusal::Unreadable(HWP_ENCRYPTED)));
        assert_eq!(extract("a.hwp", &hwp_of(0b101, &body, &[])), Err(Refusal::Unreadable(HWP_DISTRIBUTION)));
        assert_eq!(extract("a.hwp", &hwp_of(0, &body, &["/ViewText"])), Err(Refusal::Unreadable(HWP_DISTRIBUTION)));
        assert_eq!(extract("a.hwp", &hwp_of(1, &[], &[])), Err(Refusal::Unreadable(BROKEN)), "no sections");
        assert_eq!(extract("a.hwp", &hwp_of(0, &[para_rec(0, " ")], &[])), Err(Refusal::Unreadable(NO_TEXT)));
        let mut not_deflate = hwp_of(0, &body, &[]);
        not_deflate[..].iter_mut().skip(512).step_by(7).for_each(|b| *b ^= 0x5a);
        assert!(matches!(extract("a.hwp", &not_deflate), Err(Refusal::Unreadable(_))), "a corrupted container");
        let doc = hwp_of(0, &body, &[]);
        for cut in [0, 100, 512, doc.len() / 2] {
            assert!(matches!(extract("a.hwp", &doc[..cut]), Err(Refusal::Unreadable(_))), "cut at {cut}");
        }
    }

    /// The user's own plan, an HWP 5.0 file with nested and merged-cell tables. Read in place, never copied.
    /// Set `REAL_HWP` to a local copy of the 2026 AX브릿지 운영 계획 .hwp to run this; the document is not in the repo.
    #[test]
    fn a_real_hwp_plan_keeps_its_schedule_rows() {
        let Some(path) = std::env::var_os("REAL_HWP") else { return eprintln!("skipped: REAL_HWP is not set") };
        let bytes = std::fs::read(&path).unwrap();
        let text = extract("운영 계획.hwp", &bytes).unwrap();
        if let Ok(to) = std::env::var("HWP_DUMP") {
            std::fs::write(to, &text).unwrap();
        }
        for row in ["사전 요구도 조사 | 26.06.26.~26.07.10.", "전공 별 예산 계획서 제출 | 26.08.31.(월)까지", "최종 결과보고 | 27년 02월", "41,850,000"] {
            assert!(text.contains(row), "{row:?} missing from:\n{text}");
        }
    }

    #[test]
    fn clipping_counts_characters_not_bytes() {
        assert_eq!(clip("가나다라", 2), ("가나", true));
        assert_eq!(clip("가나", 2), ("가나", false));
    }
}
