"""Self-signed HTTPS for the Meta Quest stage.

WebXR (immersive-vr) and the headset microphone only work in a secure context.
A LAN address over plain HTTP is not one, so the host also listens on HTTPS with
a locally generated certificate. The Quest Browser shows a one-time warning for
it ("Avançado → Continuar"); after that the page is a secure context.

The certificate is built with pycryptodomex (already bundled through yt-dlp) and
a tiny DER encoder, so no OpenSSL binary or extra dependency is required.
"""
from __future__ import annotations

import datetime as _dt
import ipaddress
import json
import secrets
import ssl
from pathlib import Path

try:
    from Cryptodome.Hash import SHA256
    from Cryptodome.PublicKey import RSA
    from Cryptodome.Signature import pkcs1_15
except ImportError:  # pragma: no cover - reported to the user by the caller
    RSA = None


def available() -> bool:
    return RSA is not None


# ---------------------------------------------------------------- DER helpers
def _len(size: int) -> bytes:
    if size < 0x80:
        return bytes([size])
    raw = size.to_bytes((size.bit_length() + 7) // 8, "big")
    return bytes([0x80 | len(raw)]) + raw


def _tlv(tag: int, content: bytes) -> bytes:
    return bytes([tag]) + _len(len(content)) + content


def _seq(*items: bytes) -> bytes:
    return _tlv(0x30, b"".join(items))


def _set(*items: bytes) -> bytes:
    return _tlv(0x31, b"".join(items))


def _int(value: int) -> bytes:
    raw = value.to_bytes(max(1, (value.bit_length() + 8) // 8), "big")
    return _tlv(0x02, raw)


def _oid(dotted: str) -> bytes:
    parts = [int(p) for p in dotted.split(".")]
    body = bytearray([40 * parts[0] + parts[1]])
    for part in parts[2:]:
        chunk = [part & 0x7F]
        part >>= 7
        while part:
            chunk.append(0x80 | (part & 0x7F))
            part >>= 7
        body.extend(reversed(chunk))
    return _tlv(0x06, bytes(body))


def _time(moment: _dt.datetime) -> bytes:
    if moment.year < 2050:
        return _tlv(0x17, moment.strftime("%y%m%d%H%M%SZ").encode())
    return _tlv(0x18, moment.strftime("%Y%m%d%H%M%SZ").encode())


def _name(common_name: str) -> bytes:
    return _seq(
        _set(_seq(_oid("2.5.4.10"), _tlv(0x0C, b"VoxStage"))),
        _set(_seq(_oid("2.5.4.3"), _tlv(0x0C, common_name.encode()))),
    )


def _certificate(key, hosts: list[str]) -> bytes:
    sha256_rsa = _seq(_oid("1.2.840.113549.1.1.11"), b"\x05\x00")
    now = _dt.datetime.now(_dt.timezone.utc).replace(microsecond=0)
    alt_names = []
    for host in hosts:
        try:
            alt_names.append(_tlv(0x87, ipaddress.ip_address(host).packed))
        except ValueError:
            alt_names.append(_tlv(0x82, host.encode()))
    extensions = _tlv(0xA3, _seq(
        _seq(_oid("2.5.29.17"), _tlv(0x04, _seq(*alt_names))),                     # subjectAltName
        _seq(_oid("2.5.29.19"), _tlv(0x01, b"\xff"), _tlv(0x04, _seq())),          # basicConstraints CA:false
        _seq(_oid("2.5.29.37"), _tlv(0x04, _seq(_oid("1.3.6.1.5.5.7.3.1")))),      # extKeyUsage serverAuth
    ))
    name = _name("VoxStage VR")
    tbs = _seq(
        _tlv(0xA0, _int(2)),                       # v3
        _int(secrets.randbits(63) | 1),
        sha256_rsa,
        name,
        _seq(_time(now - _dt.timedelta(days=1)), _time(now + _dt.timedelta(days=397))),
        name,
        key.publickey().export_key("DER"),         # SubjectPublicKeyInfo
        extensions,
    )
    signature = pkcs1_15.new(key).sign(SHA256.new(tbs))
    return _seq(tbs, sha256_rsa, _tlv(0x03, b"\x00" + signature))


def _pem(label: str, der: bytes) -> str:
    import base64
    body = base64.encodebytes(der).decode().replace("\n", "")
    lines = [body[i:i + 64] for i in range(0, len(body), 64)]
    return f"-----BEGIN {label}-----\n" + "\n".join(lines) + f"\n-----END {label}-----\n"


def ensure_certificate(directory: Path, hosts: list[str]) -> tuple[Path, Path]:
    """Create (or reuse) a certificate valid for the given IPs / host names."""
    directory.mkdir(parents=True, exist_ok=True)
    cert_file, key_file, meta_file = directory / "vr-cert.pem", directory / "vr-key.pem", directory / "vr-cert.json"
    wanted = sorted(set(hosts))
    try:
        meta = json.loads(meta_file.read_text(encoding="utf-8"))
        expires = _dt.datetime.fromisoformat(meta["expires"])
        if (meta.get("hosts") == wanted and cert_file.is_file() and key_file.is_file()
                and expires - _dt.datetime.now(_dt.timezone.utc) > _dt.timedelta(days=14)):
            return cert_file, key_file
    except (OSError, ValueError, KeyError):
        pass
    if not available():
        raise RuntimeError("pycryptodomex não está instalado; o HTTPS do modo VR ficou desativado.")
    key = RSA.generate(2048)
    cert = _certificate(key, wanted)
    key_file.write_text(key.export_key("PEM").decode(), encoding="utf-8")
    cert_file.write_text(_pem("CERTIFICATE", cert), encoding="utf-8")
    expires = _dt.datetime.now(_dt.timezone.utc) + _dt.timedelta(days=396)
    meta_file.write_text(json.dumps({"hosts": wanted, "expires": expires.isoformat()}), encoding="utf-8")
    return cert_file, key_file


def server_context(cert_file: Path, key_file: Path) -> ssl.SSLContext:
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    context.load_cert_chain(str(cert_file), str(key_file))
    return context
