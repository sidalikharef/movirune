// SPDX-License-Identifier: GPL-3.0-or-later
//! Strict progressive, self-contained MP4 subset for the iOS player. Do not
//! send playlists, reference movies, fragmented/encrypted tracks or unknown
//! sample descriptions to AVFoundation. Media bytes stay on the verified
//! range source; only bounded metadata boxes are parsed here.
use std::io;

pub(super) const MAX_IOS_MEDIA: u64 = 8 << 30;
const MAX_MOOV: u64 = 8 << 20;
const MAX_BOXES: usize = 4096;

fn invalid() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "unsupported progressive MP4")
}

#[derive(Clone, Copy)]
struct Header {
    kind: [u8; 4],
    size: u64,
    bytes: usize,
}

fn header(data: &[u8], remaining: u64) -> io::Result<Header> {
    let small = u32::from_be_bytes(data.get(..4).ok_or_else(invalid)?.try_into().unwrap());
    let kind = data.get(4..8).ok_or_else(invalid)?.try_into().unwrap();
    let (size, bytes) = match small {
        0 => return Err(invalid()),
        1 => (
            u64::from_be_bytes(data.get(8..16).ok_or_else(invalid)?.try_into().unwrap()),
            16,
        ),
        n => (u64::from(n), 8),
    };
    if size < bytes as u64 || size > remaining {
        return Err(invalid());
    }
    Ok(Header { kind, size, bytes })
}

struct Atom<'a> {
    kind: [u8; 4],
    data: &'a [u8],
}
fn atoms(mut input: &[u8]) -> io::Result<Vec<Atom<'_>>> {
    let mut out = Vec::new();
    while !input.is_empty() {
        if out.len() >= MAX_BOXES {
            return Err(invalid());
        }
        let h = header(input, input.len() as u64)?;
        let end = usize::try_from(h.size).map_err(|_| invalid())?;
        out.push(Atom {
            kind: h.kind,
            data: &input[h.bytes..end],
        });
        input = &input[end..];
    }
    Ok(out)
}

fn one<'a>(boxes: &[Atom<'a>], kind: &[u8; 4]) -> io::Result<&'a [u8]> {
    let mut found = boxes.iter().filter(|b| &b.kind == kind);
    let value = found.next().ok_or_else(invalid)?.data;
    if found.next().is_some() {
        return Err(invalid());
    }
    Ok(value)
}
fn only(boxes: &[Atom<'_>], allowed: &[[u8; 4]]) -> io::Result<()> {
    if boxes.iter().all(|a| allowed.contains(&a.kind)) {
        Ok(())
    } else {
        Err(invalid())
    }
}
fn fullbox_entries(input: &[u8]) -> io::Result<Vec<Atom<'_>>> {
    if input.get(..8) != Some(&[0, 0, 0, 0, 0, 0, 0, 1]) {
        return Err(invalid());
    }
    let entries = atoms(&input[8..])?;
    if entries.len() != 1 {
        return Err(invalid());
    }
    Ok(entries)
}
fn track(data: &[u8]) -> io::Result<bool> {
    let trak = atoms(data)?;
    only(&trak, &[*b"tkhd", *b"edts", *b"mdia", *b"udta", *b"free"])?;
    let mdia = atoms(one(&trak, b"mdia")?)?;
    only(&mdia, &[*b"mdhd", *b"hdlr", *b"minf", *b"free"])?;
    let handler = one(&mdia, b"hdlr")?.get(8..12).ok_or_else(invalid)?;
    let video = match handler {
        b"vide" => true,
        b"soun" => false,
        _ => return Err(invalid()),
    };
    let minf = atoms(one(&mdia, b"minf")?)?;
    only(&minf, &[*b"vmhd", *b"smhd", *b"dinf", *b"stbl", *b"free"])?;
    let dinf = atoms(one(&minf, b"dinf")?)?;
    only(&dinf, &[*b"dref", *b"free"])?;
    let references = fullbox_entries(one(&dinf, b"dref")?)?;
    // ISO BMFF data-entry-url flag 1 means data in this very same file.
    // A URL string, URN entry, extra reference or other flag is forbidden.
    if references[0].kind != *b"url " || references[0].data != [0, 0, 0, 1] {
        return Err(invalid());
    }
    let stbl = atoms(one(&minf, b"stbl")?)?;
    only(
        &stbl,
        &[
            *b"stsd", *b"stts", *b"ctts", *b"stsc", *b"stsz", *b"stz2", *b"stco", *b"co64",
            *b"stss", *b"sdtp", *b"sgpd", *b"sbgp", *b"cslg", *b"free",
        ],
    )?;
    let entries = fullbox_entries(one(&stbl, b"stsd")?)?;
    let entry = &entries[0];
    if entry.data.get(6..8) != Some(&[0, 1]) {
        return Err(invalid());
    }
    if video {
        if !matches!(&entry.kind, b"avc1" | b"avc3") {
            return Err(invalid());
        }
        let config = atoms(entry.data.get(78..).ok_or_else(invalid)?)?;
        only(
            &config,
            &[
                *b"avcC", *b"pasp", *b"btrt", *b"colr", *b"clap", *b"fiel", *b"free",
            ],
        )?;
        if one(&config, b"avcC")?.len() < 7 {
            return Err(invalid());
        }
    } else {
        if entry.kind != *b"mp4a" || entry.data.get(8..10) != Some(&[0, 0]) {
            return Err(invalid());
        }
        let config = atoms(entry.data.get(28..).ok_or_else(invalid)?)?;
        only(&config, &[*b"esds", *b"btrt", *b"chan", *b"free"])?;
        if one(&config, b"esds")?.len() < 8 {
            return Err(invalid());
        }
    }
    Ok(video)
}

fn movie(data: &[u8]) -> io::Result<()> {
    let boxes = atoms(data)?;
    // Exclude reference movies, fragments, compressed movie headers,
    // external media links and other unimplemented movie structures.
    only(&boxes, &[*b"mvhd", *b"trak", *b"udta", *b"free"])?;
    let _ = one(&boxes, b"mvhd")?;
    let mut videos = 0;
    let mut audios = 0;
    for item in boxes.iter().filter(|b| b.kind == *b"trak") {
        if track(item.data)? {
            videos += 1;
        } else {
            audios += 1;
        }
        if videos > 1 || audios > 1 {
            return Err(invalid());
        }
    }
    if videos != 1 {
        return Err(invalid());
    }
    Ok(())
}

pub(super) fn validate(
    length: u64,
    mut read: impl FnMut(u64, u64) -> io::Result<Vec<u8>>,
) -> io::Result<()> {
    if !(32..=MAX_IOS_MEDIA).contains(&length) {
        return Err(invalid());
    }
    let mut offset = 0;
    let mut count = 0;
    let mut ftyp = false;
    let mut moov = false;
    let mut mdat = false;
    while offset < length {
        count += 1;
        if count > 256 || length - offset < 8 {
            return Err(invalid());
        }
        let head_len = 16.min(length - offset);
        let data = read(offset, head_len)?;
        if data.len() as u64 != head_len {
            return Err(invalid());
        }
        let h = header(&data, length - offset)?;
        match &h.kind {
            b"ftyp" if !ftyp && offset == 0 && (16..=4096).contains(&h.size) => {
                let size = h.size - h.bytes as u64;
                let brands = read(offset + h.bytes as u64, size)?;
                if brands.len() as u64 != size
                    || !matches!(
                        brands.get(..4),
                        Some(
                            b"isom"
                                | b"iso2"
                                | b"iso4"
                                | b"iso5"
                                | b"iso6"
                                | b"mp41"
                                | b"mp42"
                                | b"avc1"
                                | b"M4V "
                        )
                    )
                {
                    return Err(invalid());
                }
                ftyp = true;
            }
            b"moov" if ftyp && !moov && h.size <= MAX_MOOV => {
                let size = h.size - h.bytes as u64;
                let data = read(offset + h.bytes as u64, size)?;
                if data.len() as u64 != size {
                    return Err(invalid());
                }
                movie(&data)?;
                moov = true;
            }
            b"mdat" if ftyp && h.size > h.bytes as u64 => mdat = true,
            b"free" | b"skip" | b"wide" if ftyp => {}
            _ => return Err(invalid()),
        }
        offset += h.size;
    }
    if !(ftyp && moov && mdat) {
        return Err(invalid());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    const CLIP: &[u8] = include_bytes!("../../../clients/android/assets/demo/player-test.mp4");

    fn check(data: &[u8]) -> io::Result<()> {
        validate(data.len() as u64, |offset, length| {
            let start = offset as usize;
            let end = start + length as usize;
            data.get(start..end).map(<[u8]>::to_vec).ok_or_else(invalid)
        })
    }

    #[test]
    fn original_progressive_sample_is_self_contained() {
        check(CLIP).unwrap();
    }

    #[test]
    fn reference_and_other_transport_structures_are_rejected() {
        let mutate = |from: &[u8], to: &[u8]| {
            let mut altered = CLIP.to_vec();
            let start = altered.windows(from.len()).position(|w| w == from).unwrap();
            altered[start..start + from.len()].copy_from_slice(to);
            assert!(check(&altered).is_err(), "{from:?}");
        };
        mutate(b"url \0\0\0\x01", b"url \0\0\0\0");
        mutate(b"avc1\0\0\0\0\0\0\0\x01", b"avc1\0\0\0\0\0\0\0\x02");
        mutate(b"avc1\0\0\0\0\0\0\0\x01", b"encv\0\0\0\0\0\0\0\x01");
        mutate(b"moov", b"moof");
        mutate(b"moov", b"cmov");
        mutate(b"trak", b"rmra");
        assert!(check(&CLIP[..CLIP.len() - 1]).is_err());
        assert!(check(b"#EXTM3U\nhttps://owned.invalid/sample.mp4").is_err());
    }
}
