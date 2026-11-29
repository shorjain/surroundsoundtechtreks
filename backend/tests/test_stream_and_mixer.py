import struct
from fastapi.testclient import TestClient
from app.main import app

api = TestClient(app)

def new_room(**party):
    room = api.post("/api/rooms", json=party).json()
    return room["code"], {"X-Host-Token": room["hostToken"]}

def join(code, name, **extra):
    return api.post(f"/api/rooms/{code}/devices", json={"name": name, **extra})

def pcm(frames, value):
    return struct.pack(f"<{frames * 2}h", *[value] * frames * 2)

def test_party_details_and_auto_split():
    code, _ = new_room(name="Disco night", maxPhones=3)
    ids = [join(code, "A").json()["id"]]
    assert api.get(f"/api/rooms/{code}").json()["devices"][0]["auto"] == "center"  # alone: plays both
    ids += [join(code, n).json()["id"] for n in "BC"]
    state = api.get(f"/api/rooms/{code}").json()
    assert state["party"]["name"] == "Disco night" and "hostToken" not in state
    assert [d["auto"] for d in state["devices"]] == ["left", "right", "left"]
    assert join(code, "B2", id=ids[1]).json()["id"] == ids[1]  # a reloaded phone keeps its place
    assert join(code, "D").status_code == 409                  # a fourth phone is one too many

def test_mono_party_plays_everything_everywhere():
    code, _ = new_room(mode="mono")
    join(code, "A"), join(code, "B")
    assert [d["auto"] for d in api.get(f"/api/rooms/{code}").json()["devices"]] == ["center", "center"]

def test_mixer_changes_only_what_was_sent():
    code, host = new_room()
    phone = join(code, "A").json()["id"]
    api.patch(f"/api/rooms/{code}/devices/{phone}", json={"channel": "right"}, headers=host)
    api.patch(f"/api/rooms/{code}/devices/{phone}", json={"volume": 0.4}, headers=host)
    api.patch(f"/api/rooms/{code}/mix", json={"bassDb": 6}, headers=host)
    api.patch(f"/api/rooms/{code}/mix", json={"master": 2}, headers=host)
    api.post(f"/api/rooms/{code}/devices/{phone}/identify", headers=host)
    state = api.get(f"/api/rooms/{code}").json()
    device = state["devices"][0]
    assert (device["channel"], device["volume"], device["identify"]) == ("right", 0.4, 1)
    assert (state["mix"]["bassDb"], state["mix"]["master"]) == (6, 2)
    assert api.patch(f"/api/rooms/{code}/mix", json={"master": 99}, headers=host).status_code == 422
    assert api.patch(f"/api/rooms/{code}/mix", json={"master": 1}, headers={"X-Host-Token": "x"}).status_code == 403

def test_live_stream_relay():
    code, host = new_room()
    play = api.post(f"/api/rooms/{code}/play", json={"track": "stream", "sampleRate": 8000, "leadMs": 3000}, headers=host).json()
    url = f"/api/rooms/{code}/stream/{play['id']}"
    assert api.post(f"{url}/0", content=pcm(4, 1), headers={"X-Host-Token": "x"}).status_code == 403
    api.post(f"{url}/4", content=pcm(4, 2), headers=host)  # out of order on purpose
    api.post(f"{url}/0", content=pcm(4, 1), headers=host)
    data = api.get(f"{url}/from/0").content
    assert struct.unpack_from("<II", data, 0) == (0, 4) and struct.unpack_from("<II", data, 24) == (4, 4)
    assert struct.unpack_from("<II", api.get(f"{url}/from/4").content, 0) == (4, 4)
    api.post(f"{url}/{8000 * 25}", content=pcm(4, 3), headers=host)  # 25 s later: old audio is dropped
    assert len(api.get(f"{url}/from/0").content) == 24
    api.post(f"/api/rooms/{code}/stop", headers=host)
    assert api.get(f"{url}/from/0").status_code == 404
    assert api.post(f"{url}/8", content=pcm(4, 1), headers=host).status_code == 409

def test_upload_must_exist_before_play():
    code, host = new_room()
    assert api.post(f"/api/rooms/{code}/play", json={"track": "upload"}, headers=host).status_code == 400

def test_network_never_offers_loopback():
    ip = api.get("/api/network").json()["lanIp"]
    assert ip is None or not ip.startswith("127.")
