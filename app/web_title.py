"""Read the title of one public HTTPS page without cookies or a browser session."""
from html.parser import HTMLParser
from http.client import HTTPSConnection
from ipaddress import ip_address
import re
import socket
import sys
from urllib.parse import urljoin, urlsplit, unquote

LIMIT = 256 * 1024


class Head(HTMLParser):
    def __init__(self):
        super().__init__()
        self.in_title = self.done = False
        self.title = self.preview = ""

    def handle_starttag(self, tag, attrs):
        if self.done:
            return
        if tag == "body":
            self.done = True
        elif tag == "title":
            self.in_title = True
        elif tag == "meta":
            fields = dict(attrs)
            if (fields.get("property") or fields.get("name")) in ("og:title", "twitter:title"):
                self.preview = fields.get("content") or ""

    def handle_endtag(self, tag):
        if tag in ("title", "head"):
            self.in_title = False
            self.done = True

    def handle_data(self, data):
        if self.in_title and not self.done:
            self.title += data

    def result(self):
        value = " ".join((self.title.strip() or self.preview).split())
        if len(value) > 512 or re.match(r"^(sign in|log in|anmelden|just a moment|access denied|attention required)\b", value, re.I):
            return ""
        return value


def eligible(url):
    if len(url) > 8192 or not url.isascii() or any(ord(c) < 33 for c in url):
        return False
    u = urlsplit(url)
    host = u.hostname or ""
    if u.scheme != "https" or u.port not in (443, None) or u.username is not None:
        return False
    if not re.fullmatch(r"[a-z0-9.-]+\.[a-z]{2,63}", host):
        return False
    if host.endswith((".localhost", ".local", ".lan", ".corp", ".internal", ".invalid", ".test", ".onion")):
        return False
    # Avoid signed and action links, account flows and meeting invitations.
    if re.search(r"(?:^|[/?&=._-])(?:auth|login|logout|signout|unsubscribe|join|invite|reset|verify|confirm|delete|token|key|secret|signature|sig|code|access_token|id_token|password|sso|oauth2?)(?:$|[/?&=._-])",
                 unquote(u.path + "?" + u.query), re.I):
        return False
    return True


def public_address(host):
    addresses = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    for entry in addresses:
        ip = ip_address(entry[4][0])
        if not ip.is_global or ip.is_multicast or ip.is_reserved or getattr(ip, "ipv4_mapped", None):
            return None
    addresses.sort(key=lambda result: result[0] != socket.AF_INET)
    return addresses[0][4][0] if addresses else None


def lookup(url):
    for attempt in range(3):
        if not eligible(url):
            return ""
        u = urlsplit(url)
        address = public_address(u.hostname)
        if not address:
            return ""
        # Connect only to the validated IP. HTTPS still checks the hostname.
        conn = HTTPSConnection(u.hostname, timeout=2)
        conn._create_connection = lambda dest, *args: socket.create_connection((address, 443), *args)
        try:
            path = (u.path or "/") + (("?" + u.query) if u.query else "")
            conn.request("GET", path, headers={"Accept": "text/html,application/xhtml+xml", "User-Agent": "TeamsCompanion/1.0"})
            response = conn.getresponse()
            if response.status in (301, 302, 303, 307, 308):
                target = urljoin(url, response.getheader("Location") or "")
                if not target or target == url or urlsplit(target).hostname != u.hostname:
                    return ""
                url = target
                continue
            if response.status != 200 or response.headers.get_content_type() not in ("text/html", "application/xhtml+xml"):
                return ""
            parser = Head()
            charset = response.headers.get_content_charset() or "utf-8"
            data = bytearray()
            while len(data) < LIMIT:
                block = response.read1(min(16384, LIMIT - len(data)))
                if not block:
                    break
                data.extend(block)
                if re.search(b"</(?:title|head)\\s*>|<body[ >]", data, re.I):
                    break
            parser.feed(data.decode(charset, errors="replace"))
            return parser.result()
        finally:
            conn.close()
    return ""


if __name__ == "__main__":
    try:
        print(lookup(sys.stdin.readline(8194).strip()))
    except Exception:
        # Never put pasted addresses or page contents in the system log.
        pass
