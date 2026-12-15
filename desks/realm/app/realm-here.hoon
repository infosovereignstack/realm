::  app/realm-here.hoon: which ships run Realm?
::
::  We publish /here by remote scry, so any ship can read it without
::  sending us a message. To learn whether another ship runs Realm we
::  ask for its /here: a ship without Realm has nothing to give and does
::  not answer, so after .wait we cancel the request and count it out.
::  Nothing is ever sent to the other ship's agents, so asking costs a
::  ship without Realm nothing.
::
::  poke  %json  {"probe": ["~zod", ...]}   check these ships (cached)
::  scry  /x/ships/json                      {"~zod": true, ...}
::  watch /updates                           {"~zod": true} per answer
::
/+  default-agent, dbug
|%
+$  card  card:agent:gall
+$  sight  [here=? at=@da]
+$  state-0  [%0 seen=(map ship sight) asking=(set ship)]
::  how long to wait for an answer
++  wait  ~m3
::  how long an answer holds before we ask again
++  ttl
  |=  here=?
  ?:(here ~d30 ~d7)
++  marker  `path`/here
--
%-  agent:dbug
=|  state-0
=*  state  -
^-  agent:gall
=<
|_  =bowl:gall
+*  this  .
    def   ~(. (default-agent this %|) bowl)
    hc    ~(. +> bowl)
::
++  on-init
  ^-  (quip card _this)
  :_  this
  [%pass /here %grow marker [%noun %0]]~
::
++  on-save  !>(state)
::
++  on-load
  |=  old=vase
  ^-  (quip card _this)
  `this(state !<(state-0 old))
::
++  on-poke
  |=  [=mark =vase]
  ^-  (quip card _this)
  ?>  =(our src):bowl
  ?.  ?=(%json mark)  (on-poke:def mark vase)
  =/  jon=json  !<(json vase)
  =/  ships=(list ship)
    %.  jon
    =,  dejs:format
    (ot ~[probe+(ar (su ;~(pose ;~(pfix sig fed:ag) fed:ag)))])
  =/  todo=(list ship)
    %~  tap  in
    %-  silt
    %+  skim  ships
    |=  s=ship
    ?&  !=(s our.bowl)
        !(~(has in asking) s)
        ?~  old=(~(get by seen) s)  &
        (gth now.bowl (add at.u.old (ttl here.u.old)))
    ==
  :_  this(asking (~(gas in asking) todo))
  %-  zing
  %+  turn  todo
  |=  s=ship
  :~  [%pass /ask/(scot %p s) %arvo %a %keen ~ s (spar-path:hc s)]
      [%pass /wait/(scot %p s) %arvo %b %wait (add now.bowl wait)]
  ==
::
++  on-watch
  |=  =path
  ^-  (quip card _this)
  ?>  =(our src):bowl
  ?+  path  (on-watch:def path)
    [%updates ~]  `this
  ==
::
++  on-peek
  |=  =path
  ^-  (unit (unit cage))
  ?+  path  (on-peek:def path)
      [%x %ships ~]
    :^  ~  ~  %json
    !>  ^-  json
    :-  %o
    %-  malt
    %+  turn  ~(tap by seen)
    |=([s=ship v=sight] [(scot %p s) b+here.v])
  ==
::
++  on-arvo
  |=  [=wire sign=sign-arvo]
  ^-  (quip card _this)
  ?+  wire  (on-arvo:def wire sign)
      [%here ~]  `this
  ::
      [%ask @ ~]
    =/  s=ship  (slav %p i.t.wire)
    ?.  (~(has in asking) s)  `this
    ::  the answer: %sage from ships on the new protocol, %tune from old;
    ::  an empty one means they have no /here
    =/  here=?
      ?+  sign  |
        [%ames %sage *]  ?=(^ q.sage.sign)
        [%ames %tune *]  ?~(roar.sign | ?=(^ q.dat.u.roar.sign))
      ==
    =^  cards  state  (found:hc s here)
    [cards this]
  ::
      [%wait @ ~]
    =/  s=ship  (slav %p i.t.wire)
    ?.  (~(has in asking) s)  `this
    =^  cards  state  (found:hc s |)
    :_  this
    [[%pass /ask/(scot %p s) %arvo %a %yawn s (spar-path:hc s)] cards]
  ==
::
++  on-agent  on-agent:def
++  on-leave  on-leave:def
++  on-fail   on-fail:def
--
|_  =bowl:gall
::  where another ship's realm-here publishes /here (its first revision)
::
++  spar-path
  |=  s=ship
  ^-  path
  (welp ~[%g %x '1' dap.bowl %$ '1'] marker)
::
++  found
  |=  [s=ship here=?]
  ^-  (quip card _state)
  =.  asking  (~(del in asking) s)
  =.  seen  (~(put by seen) s [here now.bowl])
  :_  state
  [%give %fact ~[/updates] %json !>(`json`o+(my [(scot %p s) b+here]~))]~
--
