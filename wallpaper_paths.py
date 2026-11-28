import errno
import os
import re
import stat

INVALID_NAME = re.compile(r'[\x00-\x1f<>:"|?*]|[. ]\Z')
DEVICE_NAME = re.compile(r"^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³]) *(?:\.|$)", re.I)

if os.name == "nt":
    import ctypes
    from ctypes import wintypes

    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    get_drive_type = kernel32.GetDriveTypeW
    get_drive_type.argtypes = [wintypes.LPCWSTR]
    get_drive_type.restype = wintypes.UINT
    get_attributes = kernel32.GetFileAttributesW
    get_attributes.argtypes = [wintypes.LPCWSTR]
    get_attributes.restype = wintypes.DWORD


def relative_media_parts(value):
    if not isinstance(value, str) or value.startswith(("/", "\\")):
        return None
    parts = [part for part in re.split(r"[\\/]", value) if part not in ("", ".")]
    if not parts or any(INVALID_NAME.search(part) or DEVICE_NAME.match(part) for part in parts):
        return None
    return parts


def local_absolute_path(value):
    if not isinstance(value, str):
        return None
    drive, tail = os.path.splitdrive(value)
    if os.name == "nt":
        if not re.fullmatch(r"[A-Za-z]:", drive) or not tail.startswith(("/", "\\")):
            return None
    elif drive or not tail.startswith("/") or tail.startswith("//"):
        return None
    root = drive + os.sep
    suffix = tail.lstrip("/\\")
    parts = relative_media_parts(suffix) if suffix else []
    return os.path.join(root, *parts) if parts is not None else None


def local_path(value, directory=False, allow_new_file=False):
    absolute = local_absolute_path(value)
    if absolute is None:
        return None
    drive, tail = os.path.splitdrive(absolute)
    root = drive + os.sep
    if os.name == "nt" and get_drive_type(root) not in {2, 3, 5, 6}:
        return None
    parts = [part for part in tail.split(os.sep) if part]
    if not parts:
        return root if directory else None
    current = root
    for index, part in enumerate(parts):
        current = os.path.join(current, part)
        last = index == len(parts) - 1
        try:
            if os.name == "nt":
                # Windows lstat can traverse some reparse tags. Check entry attributes first.
                # Windows 的 lstat 可能穿过某些重解析点，因此必须先检查目录项属性。
                attributes = get_attributes(current)
                if attributes == 0xFFFFFFFF:
                    if last and allow_new_file and ctypes.get_last_error() == 2:
                        return current
                    return None
                if attributes & (stat.FILE_ATTRIBUTE_REPARSE_POINT | stat.FILE_ATTRIBUTE_DEVICE):
                    return None
            info = os.lstat(current)
        except FileNotFoundError:
            return current if last and allow_new_file else None
        except OSError as error:
            if error.errno in {errno.ENOTDIR, errno.EACCES, errno.EPERM, errno.ELOOP, errno.ENAMETOOLONG, errno.EINVAL}:
                return None
            raise
        if not last or directory:
            if not stat.S_ISDIR(info.st_mode):
                return None
        elif not stat.S_ISREG(info.st_mode) or info.st_nlink > 1:
            return None
    return current


def wallpaper_file(directory, value, extensions=None):
    parts = relative_media_parts(value)
    if not parts or (extensions and os.path.splitext(parts[-1])[1].lower() not in extensions):
        return None
    base = local_absolute_path(directory)
    return local_path(os.path.join(base, *parts)) if base else None


def wallpaper_destination(directory, name):
    parts = relative_media_parts(name)
    base = local_absolute_path(directory)
    if not base or not parts:
        return None
    return local_path(os.path.join(base, *parts), allow_new_file=True)