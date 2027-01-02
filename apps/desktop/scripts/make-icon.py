#!/usr/bin/env python3
"""生成一个 1024x1024 的图标源文件。只依赖标准库。

画面：深墨色圆角方块 + 中间一个空心圆环，代表"文档里的块"。
"""
import struct
import zlib

SIZE = 1024
INK = (43, 43, 40)
PAPER = (251, 251, 250)
ACCENT = (75, 63, 227)


def rounded_rect(x, y, r, w, h):
    """点 (x,y) 是否在圆角矩形内"""
    if x < 0 or y < 0 or x >= w or y >= h:
        return False
    cx = min(max(x, r), w - r - 1)
    cy = min(max(y, r), h - r - 1)
    dx = x - cx
    dy = y - cy
    return dx * dx + dy * dy <= r * r


def make_pixels():
    rows = []
    cx = cy = SIZE / 2
    outer = SIZE * 0.28
    inner = SIZE * 0.17
    margin = SIZE * 0.06
    radius = SIZE * 0.22

    for y in range(SIZE):
        row = bytearray()
        row.append(0)  # filter type 0
        for x in range(SIZE):
            if not rounded_rect(x, y, radius, SIZE, SIZE):
                row.extend((0, 0, 0, 0))
                continue
            base = INK
            # 背景板内缘留一点纸色
            if not rounded_rect(x - margin, y - margin, radius * 0.8, SIZE - 2 * margin, SIZE - 2 * margin):
                base = PAPER
            d = ((x - cx) ** 2 + (y - cy) ** 2) ** 0.5
            if inner <= d <= outer:
                base = ACCENT
            row.extend((*base, 255))
        rows.append(bytes(row))
    return b"".join(rows)


def chunk(tag, data):
    out = struct.pack(">I", len(data)) + tag + data
    out += struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    return out


def write_png(path):
    raw = make_pixels()
    ihdr = struct.pack(">IIBBBBB", SIZE, SIZE, 8, 6, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", ihdr)
    png += chunk(b"IDAT", zlib.compress(raw, 9))
    png += chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)
    print(f"wrote {path} ({len(png)} bytes)")


if __name__ == "__main__":
    write_png("icon-source.png")
