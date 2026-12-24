#!/usr/bin/env python3
"""Realm's call tones: the ones Talon plays (github.com/nisfeb/talon).

  python3 tones/make.py android/app/src/main/res/raw

Writes dial.wav (heard while a call we placed rings), joined.wav and left.wav
(someone comes into a room or leaves it). The notes, lengths, envelope and
levels are those of Talon's core/.../call/CallSounds.kt; see NOTICE.md.
"""
import math
import struct
import sys
import wave

RATE = 44_100


def tone(notes, seconds, gain):
    """The notes together: a short attack so it doesn't click, then a long decay."""
    n = int(RATE * seconds)
    attack = max(1, int(RATE * 0.008))
    out = []
    for i in range(n):
        v = sum(math.sin(2 * math.pi * hz * i / RATE) for hz in notes) / len(notes)
        env = i / attack if i < attack else ((n - i) / (n - attack)) ** 2
        out.append(v * env * gain)
    return out


dial = tone([440, 480], 1.6, 0.22) + [0.0] * (3 * RATE)  # loops: a ring, then 3 s of quiet
joined = tone([587.33], 0.11, 0.20) + tone([880], 0.16, 0.20)
left = joined[::-1]  # leaving is arriving, backwards

for name, samples in {'dial': dial, 'joined': joined, 'left': left}.items():
    with wave.open(f'{sys.argv[1]}/{name}.wav', 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(b''.join(struct.pack('<h', int(max(-1, min(1, v)) * 32767)) for v in samples))
