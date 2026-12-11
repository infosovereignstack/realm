#!/usr/bin/env python3
"""Drive the harness on two fake ships with headless Chrome.

Scenario 1, room mesh: ~zod hosts a trunk line for ~zod and ~bus, both
pages enter it, and must connect peer to peer with audio and data.
Scenario 2, 1:1 call: ~zod rings ~bus, sends one offer, ~bus accepts.

Needs serve.py running on 9080 (-> ~zod) and 9081 (-> ~bus).
"""
import json, sys, time, uuid
from playwright.sync_api import sync_playwright

sys.path.insert(0, '/home/claude')
from eyre import Ship  # noqa: E402

ZOD = ('~zod', 9080, 8080, 'lidlut-tabwed-pillex-ridrup')
BUS = ('~bus', 9081, 8081, 'riddec-bicrym-ridlev-pocsef')
URL = 'http://127.0.0.1:{}/harness/index.html?{}'


def wait_for(page, pred, timeout=60):
    end = time.time() + timeout
    while time.time() < end:
        r = page.evaluate('window.results')
        if r and (r.get('error') or pred(r)):
            return r
        time.sleep(0.5)
    return page.evaluate('window.results')


def show(tag, r):
    print(f'--- {tag} ({r.get("our")})')
    for line in r.get('log', []):
        print('   ', line)
    if r.get('error'):
        print('    ERROR', r['error'])


def main():
    ok = True
    room = f'rm-harness-{uuid.uuid4().hex[:8]}'
    z = Ship(f'http://localhost:{ZOD[2]}', ZOD[3])
    z.poke('zod', 'trunk', 'trunk-action',
           {'open-room': {'name': room, 'title': 'Harness [/~zod/our]',
                          'members': ['~zod', '~bus'], 'admins': ['~zod']}})
    time.sleep(2)

    with sync_playwright() as p:
        browser = p.chromium.launch(
            executable_path='/usr/bin/google-chrome',
            args=['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
                  '--no-sandbox', '--autoplay-policy=no-user-gesture-required'])

        # ---- scenario 1: room mesh ----
        pz = browser.new_context().new_page()
        pb = browser.new_context().new_page()
        q = f'mode=room&host=~zod&name={room}'
        pz.goto(URL.format(ZOD[1], f'{q}&code={ZOD[3]}'))
        pb.goto(URL.format(BUS[1], f'{q}&code={BUS[3]}'))
        done = lambda r: r.get('received') and r.get('audioFrom')
        rz, rb = wait_for(pz, done, 90), wait_for(pb, done, 30)
        show('room / zod', rz)
        show('room / bus', rb)
        room_ok = all(r.get('received') and r.get('audioFrom') for r in (rz, rb))
        print('ROOM MESH:', 'PASS' if room_ok else 'FAIL')
        ok &= bool(room_ok)
        pz.context.close()
        pb.context.close()
        z.poke('zod', 'trunk', 'trunk-action', {'close-room': {'name': room}})

        # ---- scenario 2: 1:1 call ----
        pb = browser.new_context().new_page()
        pb.goto(URL.format(BUS[1], f'mode=call-callee&code={BUS[3]}'))
        time.sleep(4)  # callee subscribed before the ring
        pz = browser.new_context().new_page()
        pz.goto(URL.format(ZOD[1], f'mode=call-caller&callee=~bus&code={ZOD[3]}'))
        rz, rb = wait_for(pz, done, 90), wait_for(pb, done, 30)
        show('call / zod (caller)', rz)
        show('call / bus (callee)', rb)
        call_ok = all(r.get('received') and r.get('audioFrom') for r in (rz, rb))
        print('1:1 CALL:', 'PASS' if call_ok else 'FAIL')
        ok &= bool(call_ok)
        browser.close()
    sys.exit(0 if ok else 1)


if __name__ == '__main__':
    main()
