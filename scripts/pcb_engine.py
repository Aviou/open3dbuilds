"""Read one selected PCB Engine board entirely in memory using system KiCad."""

import hashlib
import json
import math
import re
import stat
import sys
import zipfile
from pathlib import Path

MIB = 1024**2
IDENTIFIER = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def unique_pairs(items):
    result = dict(items)
    require(len(items) == len(result), "Duplicate JSON key")
    return result


def read_case(source, case_id):
    require(
        isinstance(case_id, str) and IDENTIFIER.fullmatch(case_id), "Invalid case ID"
    )
    require(source.stat().st_size <= 16 * MIB, "Package exceeds 16 MiB")
    with zipfile.ZipFile(source) as archive:
        entries = archive.infolist()
        names = set(archive.namelist())
        require(
            len(entries) == len(names) <= 1024,
            "Duplicate names or excessive archive size",
        )
        for entry in entries:
            name = entry.filename
            require(
                name == entry.orig_filename
                and "\\" not in name
                and not set(name.removesuffix("/").split("/")).intersection(
                    {"", ".", ".."}
                ),
                "Invalid archive path",
            )
        manifests = [n for n in names if n.split("/")[-1] == "results.json"]
        require(
            len(manifests) == 1 and manifests[0].count("/") <= 1,
            "Expected one results manifest",
        )
        root = manifests[0].removesuffix("results.json")

        def read(name, limit):
            entry = archive.getinfo(root + name)
            require(
                0 < entry.file_size <= limit
                and not entry.flag_bits & 1
                and entry.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)
                and not stat.S_ISLNK(entry.external_attr >> 16),
                "Unsupported or oversize member",
            )
            with archive.open(entry) as stream:
                raw = stream.read(limit + 1)
            require(len(raw) == entry.file_size, "Member size mismatch")
            return raw

        def document(name):
            obj = json.loads(
                read(name, MIB).decode("utf-8"), object_pairs_hook=unique_pairs
            )
            require(isinstance(obj, dict), "Expected a JSON object")
            return obj

        case = document("results.json")["cases"][case_id]
        selected = case["selected"]
        require(
            isinstance(selected, str) and IDENTIFIER.fullmatch(selected),
            "Invalid selection",
        )
        rows = case["results"]
        require(
            isinstance(rows, list) and all(isinstance(row, dict) for row in rows),
            "Invalid candidates",
        )
        matches = [row for row in rows if row["candidate"] == selected]
        require(len(matches) == 1, "Expected exactly one selected candidate")
        row = matches[0]
        prefix = f"boards/{case_id}/board"
        raw = read(prefix + ".kicad_pcb", 16 * MIB)
        require(
            re.match(rb"\s*\(kicad_pcb\s", raw[:128]) and b"\x00" not in raw,
            "Invalid KiCad board",
        )
        digest = hashlib.sha256(raw).hexdigest()
        require(row["sha256"] == digest, "Board SHA-256 mismatch")
        require(
            all(type(row[k]) is int and row[k] >= 0 for k in ("vias", "segments"))
            and type(row["length_mm"]) in (int, float)
            and 0 <= row["length_mm"] < 1e10,
            "Invalid routing totals",
        )

        drc = document(prefix + ".json")
        require(
            drc["$schema"] == "https://schemas.kicad.org/drc.v1.json"
            and drc["source"] == "board.kicad_pcb"
            and drc["coordinate_units"] == "mm"
            and isinstance(drc["included_severities"], list)
            and sorted(drc["included_severities"]) == ["error", "exclusion", "warning"]
            and all(
                drc[key] == []
                for key in ("violations", "unconnected_items", "schematic_parity")
            ),
            "Missing, incomplete or nonempty saved DRC results",
        )
        ignored = drc["ignored_checks"]
        require(
            isinstance(ignored, list)
            and all(
                isinstance(item, dict)
                and isinstance(item.get("key"), str)
                and item["key"]
                for item in ignored
            ),
            "Invalid ignored check list",
        )
        return raw, {
            "caseId": case_id,
            "candidate": selected,
            "sha256": digest,
            "vias": row["vias"],
            "segments": row["segments"],
            "lengthMm": row["length_mm"],
            "ignoredChecks": len(ignored),
        }


def inspect_package(source, case_id):
    import pcbnew as pcb
    from board_info import inspect

    raw, meta = read_case(source, case_id)
    reader = pcb.PCB_IO_KICAD_SEXPR()
    item = reader.Parse(raw.decode("utf-8"))
    board = item.GetBoard()
    require(board is not None, "Failed to parse PCB")
    tracks = list(board.GetTracks())
    segments = [track for track in tracks if track.Type() != pcb.PCB_VIA_T]
    length = math.fsum(pcb.ToMM(track.GetLength()) for track in segments)
    require(
        len(segments) == meta["segments"]
        and len(tracks) - len(segments) == meta["vias"]
        and math.isclose(length, meta["lengthMm"], abs_tol=0.0001, rel_tol=0),
        "Routing totals disagree with KiCad",
    )
    return {**inspect(board), "pcbEngine": meta}


if __name__ == "__main__":
    print(json.dumps(inspect_package(Path(sys.argv[1]), sys.argv[2]), allow_nan=False))
