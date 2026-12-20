#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Build a better still for one wallpaper (scene composite or video frame) into a cache file.
Reads the workshop folder only; never writes into it (unlike prepare_hd_wallpaper.py).
为单张壁纸生成更清晰的静态图（场景合成或视频截帧），写到缓存文件；只读创意工坊目录。

    python hd_source.py <wallpaper_dir> <out.jpg>
    python hd_source.py --serve      # JSON lines on stdin/stdout: {"dir", "out"} -> result

Prints one JSON line: {"ok": bool, "source": str, "width": int, "height": int}
"""
import contextlib
import json
import os
import shutil
import stat
import struct
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, ROOT)

import prepare_hd_wallpaper as hd  # noqa: E402


def find(d, name):
    lower = name.lower()
    for entry in os.listdir(d):
        if entry.lower() == lower:
            return os.path.join(d, entry)
    return None


def inside(wp_dir, relative):
    # The project's own relative path, only if it stays inside the wallpaper folder.
    # 项目自己的相对路径，且必须留在壁纸目录内。
    if not isinstance(relative, str) or not relative or os.path.isabs(relative):
        return None
    base = os.path.realpath(wp_dir)
    target = os.path.realpath(os.path.join(base, relative))
    if os.path.commonpath([base, target]) != base:
        return None
    try:
        return target if stat.S_ISREG(os.stat(target).st_mode) else None
    except FileNotFoundError:
        return None


def scene_video_frame(pkg, out, tmp):
    # Some scenes are one full-canvas video embedded in a .tex; static compositing gives nothing.
    # Extract that video into a scratch folder next to the cache (never the workshop folder), grab a frame, delete it.
    # 有些场景的主画面是嵌在 .tex 里的整幅视频，静态合成得不到画面。
    # 把视频提取到缓存旁的临时目录（不写创意工坊目录），截一帧后删掉。
    work = out + ".video"
    os.makedirs(work, exist_ok=True)
    try:
        video = hd.extract_scene_video(work, pkg)
        return bool(video) and hd.write_video_poster(video, tmp)
    finally:
        shutil.rmtree(work, ignore_errors=True)


def largest_opaque_texture(pkg):
    # Last resort when compositing fails (auto projection, unreadable layers) and no embedded video exists.
    # Same rule as prepare_hd_wallpaper: skip mostly transparent layers (characters, stickers).
    # 合成失败（自动投影、图层读不出）且没有内嵌视频时的兜底；和 prepare_hd_wallpaper 一样跳过大部分透明的图层。
    import extract_scene_pkg
    _, entries, data_start = extract_scene_pkg.parse_pkg(pkg)
    best, best_px = None, 0
    for name, off, ln in entries:
        if not name.lower().endswith(".tex"):
            continue
        try:
            img = hd._decode_tex(pkg, data_start, off, ln)
        except (ValueError, IndexError, EOFError, struct.error, hd.Image.UnidentifiedImageError):
            continue
        if img is not None and img.mode == "RGBA":
            # Textures are padded to powers of two with transparent pixels; crop that padding first.
            # 材质会用透明像素补到 2 的幂尺寸，先裁掉补边再判断是否"大部分透明"。
            box = img.getchannel("A").getbbox()
            if box:
                img = img.crop(box)
        if img is None or img.width * img.height <= best_px or hd._mostly_transparent(img):
            continue
        best, best_px = img, img.width * img.height
    if best is None:
        return None
    best = best.convert("RGB")
    return None if hd._is_blank(best) else best


def preview_side(wp_dir):
    for name in ("preview.jpg", "preview.png", "preview.gif"):
        p = find(wp_dir, name)
        if p:
            try:
                with hd.Image.open(p) as im:
                    return max(im.size)
            except hd.Image.UnidentifiedImageError:
                pass
    return 0


def largest_file_image(wp_dir):
    # Untyped items (presets, image packs) often ship their real pictures in files/; use the biggest one
    # only when it is actually larger than the preview.
    # 无类型条目（预设、图包）常把原图放在 files/ 里；只有比预览图大时才用最大的那张。
    root = find(wp_dir, "files")
    if not root or not stat.S_ISDIR(os.stat(root).st_mode):
        return None
    best, best_px = None, 0
    def raise_walk_error(error):
        raise error

    for dirpath, _, names in os.walk(root, onerror=raise_walk_error):
        for n in names:
            if os.path.splitext(n)[1].lower() not in (".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif"):
                continue
            try:
                with hd.Image.open(os.path.join(dirpath, n)) as im:
                    px = im.width * im.height
            except hd.Image.UnidentifiedImageError:
                continue
            if px > best_px:
                best, best_px = os.path.join(dirpath, n), px
    if not best:
        return None
    with hd.Image.open(best) as im:
        img = im.convert("RGB")
    if max(img.size) <= preview_side(wp_dir) or hd._is_blank(img):
        return None
    return img


def main(wp_dir, out):
    meta = {}
    pj = find(wp_dir, "project.json")
    if pj:
        with open(pj, encoding="utf-8") as f:
            meta = json.load(f)
    kind = str(meta.get("type", "")).lower()
    tmp = out + ".part.jpg"
    source = None
    if kind == "video" and isinstance(meta.get("file"), str):
        video = inside(wp_dir, meta["file"]) or find(wp_dir, os.path.basename(meta["file"]))
        if video and hd.write_video_poster(video, tmp):
            source = "video-frame"
    elif kind == "scene":
        pkg = find(wp_dir, "scene.pkg")
        img = hd.composite_scene(pkg) if pkg else None
        if img is not None and not hd._is_blank(img):
            hd.fit_16x9(img).save(tmp, quality=92)
            source = "composite"
        elif pkg and scene_video_frame(pkg, out, tmp):
            source = "scene-video-frame"
        elif pkg:
            tex = largest_opaque_texture(pkg)
            if tex is not None and max(tex.size) > preview_side(wp_dir):
                hd.fit_16x9(tex).save(tmp, quality=92)
                source = "largest-opaque-texture"
    elif not kind:
        img = largest_file_image(wp_dir)
        if img is not None:
            hd.fit_16x9(img).save(tmp, quality=92)
            source = "files-image"
    if not source:
        return {"ok": False, "source": "no-source"}
    os.replace(tmp, out)
    with hd.Image.open(out) as im:
        w, h = im.size
    return {"ok": True, "source": source, "width": w, "height": h}


def run(wp_dir, out):
    # prepare_hd_wallpaper prints progress; keep stdout for the one JSON result line.
    # prepare_hd_wallpaper 会打印进度；stdout 只留给那一行 JSON 结果。
    try:
        with contextlib.redirect_stdout(sys.stderr):
            return main(wp_dir, out)
    except Exception as exc:  # report the failure to the server instead of a traceback
        return {"ok": False, "source": "error:" + type(exc).__name__}


def serve():
    # Long-lived worker: one JSON job per stdin line, one JSON result per stdout line.
    # Saves the interpreter and Pillow/PyAV start-up on every wallpaper.
    # 常驻进程：stdin 每行一个任务，stdout 每行一个结果；省掉每张图的解释器和库启动开销。
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            job = json.loads(line)
            result = run(job["dir"], job["out"])
        except (ValueError, KeyError, TypeError):
            result = {"ok": False, "source": "bad-job"}
        sys.stdout.write(json.dumps(result) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    if sys.argv[1:] == ["--serve"]:
        serve()
    else:
        sys.stdout.write(json.dumps(run(sys.argv[1], sys.argv[2])) + "\n")
