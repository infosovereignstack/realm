# Discovery

Find apps, groups, videos, forums and whatever else people care about, through
your %pals. An Urbit app: the agent `%discovery` and a page at
`/apps/discovery`.

## Where things come from

| What | Asked of | How often |
| --- | --- | --- |
| Public and private groups a pal hosts (never secret ones) | their `%groups`, `/server/groups/index` | once a day |
| Groups on a pal's profile | our own `%contacts`, then the group's host | once a week |
| Apps a pal publishes | their `%treaty`, `/alliance`, then each app's docket | once a day, dockets once a week |
| Pages a pal publishes with Lattice | our own Lattice, when Pages is opened | once a day |
| Public Kinos | our own `%kino`, when Videos is opened | when opened |
| What pals' friends have, unless Friends + 1 is off | the pal's `%discovery`, `/v1/friends/~us` | once a day |
| What pals share here | their `%discovery`, `/v1/posts/~us` | one subscription, changes only |

The first four work with pals who don't have Discovery.

## Keeping it quiet

- `%pals` is our own: it's read locally and tells us about changes.
- Other ships are asked only while the page is open, six questions every two
  seconds, and the question is left as soon as it's answered.
- A pal is asked about groups first and the rest once it has answered, so a
  ship that's away costs one waiting message. It isn't asked again meanwhile.
- Refresh is the one way to be loud: it asks every pal everything at once,
  however recently they were asked. A question still waiting for its answer
  isn't sent twice.
- +1s and comments go to the ship whose post it is, which sends them on in
  batches of five seconds.
- Friends + 1 never contacts a friend's friend. A pal who has it on too passes
  on what it already knows about its friends (at most 100 of them, ten groups,
  apps and posts each): public and private groups, never secret ones, and only
  posts shared with everyone. Only pals known to have Discovery are asked.
- No timer runs when there is nothing to send.

## Circles

Circles are the lists in `%pals`. Something shared with a circle goes to the
ships in it, and only we know the circle's name.

## Friends + 1

On at first; Settings turns it off. With it on we see what our pals' friends
have, and the pals we've added see who our friends are: the ships that are pals
both ways, never the names of lists. It takes both sides: a pal who has turned
it off tells nothing and is told nothing.

## Working on it

    npm install
    npm run build && python3 scripts/stage-desk.py /path/to/pier/discovery
    python3 ../scripts/desk.py /path/to/pier commit discovery

A new desk starts as a copy of %base. Stage and commit before `install`.
