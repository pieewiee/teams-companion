"""Run via isolated.sh only. Active() on the private bus, with a stand-in for the desktop portal."""
import os, subprocess, sys, time
from gi.repository import Gio, GLib

assert os.environ["XDG_RUNTIME_DIR"] == os.environ["HOME"] + "/run"
NAME = "org.freedesktop.impl.portal.desktop.teamsapp"
SERVICE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../bin/teams-share-portal")
DBUS = ("org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus")
OBJ = "/org/freedesktop/portal/desktop"


def connect():
    return Gio.DBusConnection.new_for_address_sync(os.environ["DBUS_SESSION_BUS_ADDRESS"],
        Gio.DBusConnectionFlags.AUTHENTICATION_CLIENT | Gio.DBusConnectionFlags.MESSAGE_BUS_CONNECTION, None, None)


def call(bus, dest, path, iface, method, sig=None, *args):
    return bus.call_sync(dest, path, iface, method, GLib.Variant(sig, args) if sig else None, None, 0, 5000, None).unpack()


portal, other = connect(), connect()
call(portal, *DBUS, "RequestName", "(su)", "org.freedesktop.portal.Desktop", 0)
active = lambda: call(other, NAME, "/net/local/TeamsShare", "net.local.TeamsShare", "Active")[0]
read = lambda bus: call(bus, NAME, OBJ, "org.freedesktop.DBus.Properties", "Get", "(ss)",
                        "org.freedesktop.impl.portal.ScreenCast", "version")
service = subprocess.Popen([sys.executable, "-B", SERVICE])
try:
    while not call(other, *DBUS, "NameHasOwner", "(s)", NAME)[0]:
        time.sleep(.01)
        assert service.poll() is None
    # Just started: wait for the portal instead of answering too early.
    late = subprocess.Popen(["busctl", "--user", "call", NAME, "/net/local/TeamsShare", "net.local.TeamsShare", "Active"],
                            stdout=subprocess.PIPE, text=True)
    time.sleep(.3)
    assert late.poll() is None, "answered before the portal could register"
    read(portal)
    assert late.communicate(timeout=5)[0].strip() == "b true"
    read(other)
    assert active(), "a foreign reader disabled the picker"
    third = connect()
    call(portal, *DBUS, "ReleaseName", "(s)", "org.freedesktop.portal.Desktop")
    call(third, *DBUS, "RequestName", "(su)", "org.freedesktop.portal.Desktop", 0)
    time.sleep(2)
    assert not active(), "a portal that never called us counts as connected"
finally:
    service.terminate()
    service.wait(5)
print("OK – portal detection after a restart, with foreign readers and without our backend")
