"""Public page lookup tests. All DNS and HTTP responses are local fixtures."""
from email.message import Message
from pathlib import Path
import socket
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "app"))
import web_title as web


class TestTitle(unittest.TestCase):
    def test_skip(self):
        for url in (
            "file:///tmp/file", "http://example.org/article", "https://example.org:8443/path",
            "https://localhost/", "https://intranet/", "https://10.1.1.1/", "https://[::1]/",
            "https://user@example.org/", "https://example.org/reset/link", "https://example.org/?token=value",
            "https://example.org/?access_token=value", "https://example.org/unsubscribe",
        ):
            self.assertFalse(web.eligible(url), url)

    def test_nonpublic_dns(self):
        for ip in ("127.0.0.1", "10.0.0.1", "169.254.169.254", "::1", "fe80::1", "ff02::1", "::ffff:127.0.0.1"):
            with patch.object(socket, "getaddrinfo", return_value=[(None, None, None, None, (ip, 443))]):
                self.assertIsNone(web.public_address("example.org"))

    @patch.object(web, "public_address", return_value="93.184.216.34")
    @patch.object(web, "HTTPSConnection")
    def test_response(self, connection, resolve):
        response = connection.return_value.getresponse.return_value
        response.status = 200
        response.headers = Message()
        response.headers["Content-Type"] = "text/html; charset=utf-8"
        response.read1.side_effect = [b"<html><head><tit", b"le>Research &amp; Tools</title></head>"]
        self.assertEqual(web.lookup("https://example.org/page?q=1#notes"), "Research & Tools")
        request = connection.return_value.request.call_args
        self.assertEqual(request.args, ("GET", "/page?q=1"))
        self.assertEqual(set(request.kwargs["headers"]), {"Accept", "User-Agent"})
        response.status = 302
        response.getheader.return_value = "https://another.example.org/"
        self.assertEqual(web.lookup("https://example.org/page"), "")
        response.status = 403
        self.assertEqual(web.lookup("https://example.org/page"), "")

    def test_meta_and_sign_in(self):
        for html, expected in [
            ('<meta property="og:title" content="Posted title"><body>', "Posted title"),
            ("<title>Sign in to your account</title>", ""),
            ("<title>Access denied</title>", ""),
        ]:
            head = web.Head()
            head.feed(html)
            self.assertEqual(head.result(), expected)


if __name__ == "__main__":
    unittest.main()
