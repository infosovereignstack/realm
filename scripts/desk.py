#!/usr/bin/env python3
"""Manage desks on a running ship through its control socket (.urb/conn.sock).

  python3 scripts/desk.py /path/to/pier commit  <desk>
  python3 scripts/desk.py /path/to/pier new     <desk>   copy of %base
  python3 scripts/desk.py /path/to/pier mount   <desk>   |mount
  python3 scripts/desk.py /path/to/pier install <desk>   |install our <desk>
  python3 scripts/desk.py /path/to/pier public  <desk>   |public <desk>

Works on a ship that runs with no console, like the moon. After `new` and `mount`, copy
the desk's files into <pier>/<desk> and run `commit`. Never kill this
mid-request: the runtime writes the reply to the socket that asked.
"""
import os, socket, struct, sys, tempfile
def jam(noun) -> bytes:
    # no backreferences: cue takes a jam without them, and what we send is a
    # dozen atoms.
    bits: list[int] = []

    def atom(value: int, width: int) -> None:
        bits.extend((value >> i) & 1 for i in range(width))

    def mat(value: int) -> None:
        if not value:
            bits.append(1)
            return
        size = value.bit_length()
        width = size.bit_length()
        bits.extend([0] * width)
        bits.append(1)
        atom(size, width - 1)
        atom(value, size)

    def go(n) -> None:
        if isinstance(n, tuple):
            bits.extend((1, 0))
            go(n[0])
            go(n[1])
        else:
            bits.append(0)
            mat(n)

    go(noun)
    out = bytearray((len(bits) + 7) // 8)
    for i, bit in enumerate(bits):
        if bit:
            out[i >> 3] |= 1 << (i & 7)
    return bytes(out)


def cue(data: bytes):
    # the ship's jam DOES use backreferences, so this has to resolve them.
    whole, at, seen = int.from_bytes(data, "little"), 0, {}

    def bit() -> int:
        nonlocal at
        value = (whole >> at) & 1
        at += 1
        return value

    def take(width: int) -> int:
        nonlocal at
        value = (whole >> at) & ((1 << width) - 1)
        at += width
        return value

    def mat() -> int:
        if bit():
            return 0
        width = 1
        while not bit():
            width += 1
        return take((1 << (width - 1)) | take(width - 1))

    def go():
        here = at
        if bit():
            if bit():
                return seen[mat()]
            seen[here] = (go(), go())
            return seen[here]
        seen[here] = mat()
        return seen[here]

    return go()


def term(name: str) -> int:
    #
    return int.from_bytes(name.encode(), "little")


def conn(request, timeout: float = 180.0):
    # the control plane: a jammed noun over a socket inside the pier, framed
    # with a version byte and a 32-bit little-endian length.
    #
    # never abandon a request in flight. The callback writes to whatever
    # channel asked, and a channel that closed first segfaults the runtime.
    body = jam(request)
    with socket.socket(socket.AF_UNIX) as sock:
        sock.settimeout(timeout)
        sock.connect(SOCK)
        sock.sendall(b"\x00" + struct.pack("<I", len(body)) + body)

        def read(count: int) -> bytes:
            buf = b""
            while len(buf) < count:
                chunk = sock.recv(count - len(buf))
                if not chunk:
                    raise RuntimeError("the control plane closed on us")
                buf += chunk
            return buf

        return cue(read(struct.unpack("<I", read(5)[1:5])[0]))


def render(noun) -> str:
    # an error comes back as a tang: pull out its %leaf lines, in order
    leaf, out = term("leaf"), []

    def tape(n):
        chars = []
        while isinstance(n, tuple):
            chars.append(chr(n[0]) if isinstance(n[0], int) and n[0] < 0x110000 else "?")
            n = n[1]
        return "".join(chars)

    def walk(n):
        if not isinstance(n, tuple):
            return
        if n[0] == leaf:
            out.append(tape(n[1]))
            return
        walk(n[0])
        walk(n[1])

    walk(noun)
    return "\n".join(out) or str(noun)[:1500]


def text(n) -> str:
    return n.to_bytes((n.bit_length() + 7) // 8, "little").decode(errors="replace") if isinstance(n, int) else repr(n)


def cord(s): return int.from_bytes(s.encode(), "little")

HEAD = "=/  m  (strand ,vase)\n;<  our=@p  bind:m  get-our\n;<  now=@da  bind:m  get-time\n"

def poke(mark, value):
    return f";<  ~  bind:m  (poke [our %hood] %{mark} !>({value}))\n"

def guard(desk):
    # a new desk is a copy of %base until your files are committed, its list
    # of agents included. Installed like that it takes over %hood and the
    # rest, and the ship loses them when the list is put right.
    return (f";<  bill=*  bind:m  (scry * /cx/{desk}/desk/bill)\n"
            "?<  (lien ;;((list @tas) bill) |=(a=@tas =(a %hood)))\n")

def steps(cmd, desk):
    if cmd == "commit":
        return poke("kiln-commit", f"[%{desk} |]")
    if cmd == "install":
        return guard(desk) + poke("kiln-install", f"[%{desk} our %{desk}]")
    if cmd == "public":
        return guard(desk) + poke("kiln-permission", f"[%{desk} / &]")
    if cmd == "new":
        # |merge <desk> our %base: a new desk that starts as a copy of %base.
        # Mount it, replace its files with yours and commit; the commit
        # removes the %base files you didn't copy in.
        return poke("kiln-merge", f"[%{desk} our %base da+now %auto]")
    if cmd == "mount":
        # the desk's current revision; a time-based case can predate a new desk
        return (f";<  =cass:clay  bind:m  (scry cass:clay /cw/{desk})\n"
                + poke("kiln-mount", f"[(en-beam [our %{desk} ud+ud.cass] /) %{desk}]"))
    sys.exit(__doc__)


if __name__ == "__main__":
    if len(sys.argv) < 4:
        sys.exit(__doc__)
    pier, cmd, desk = sys.argv[1:4]
    # unix socket paths are capped near 104 bytes, so go through a short link
    link = os.path.join(tempfile.mkdtemp(), "p")
    os.symlink(os.path.abspath(pier), link)
    SOCK = os.path.join(link, ".urb", "conn.sock")
    if cmd == "eval":
        # desk.py <pier> eval '<thread steps, ending in a @t>', for debugging.
        # our and now are bound; the last line is a cord to print.
        *body, last = desk.strip().split("\n")
        hoon = HEAD + "".join(l + "\n" for l in body) + f"(pure:m !>(`@t`{last}))"
    else:
        hoon = HEAD + steps(cmd, desk) + "(pure:m !>('ok'))"
    reply = conn((0, (term("fyrd"), (term("base"), (term("khan-eval"),
                 (term("noun"), (term("ted-eval"), cord(hoon))))))), timeout=600)
    ok = isinstance(reply[1], tuple) and reply[1][1][0] == 0
    if ok and cmd == "eval":
        print(text(reply[1][1][1][1]))
        sys.exit(0)
    print(f"{cmd} %{desk}: " + ("done" if ok else "failed"))
    if not ok:
        print(render(reply))
    sys.exit(0 if ok else 1)
