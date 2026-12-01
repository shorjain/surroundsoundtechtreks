"""Tells the host page this computer's Wi-Fi address, so the QR code points somewhere phones can reach.

The host has to open the app at 127.0.0.1 (Spotify refuses "localhost" logins), but to a phone
127.0.0.1 means the phone itself.
"""
import socket
from fastapi import APIRouter

router = APIRouter(tags=["network"])

def lan_ip():
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(("192.0.2.1", 9))  # UDP connect sends nothing; it only picks the outgoing interface
            ip = s.getsockname()[0]
        except OSError:
            return None
    return None if ip.startswith("127.") or ip == "0.0.0.0" else ip

@router.get("/network")
def network():
    return {"lanIp": lan_ip()}
