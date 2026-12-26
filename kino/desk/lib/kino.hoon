/-  *kino
|%
::  the ship that knows every public Kino
::
++  discovery  ~silfyr-molrep-dozzod-sarhut
::  a room says it's still open every 5 minutes. Silent for this long, it's gone.
::
++  silence    ~m11
++  most       200
+$  open       (map @p [=room seen=@da])
::
++  fresh
  |=  [now=@da all=open]
  ^-  open
  %-  my
  (skim ~(tap by all) |=([@p room seen=@da] (gth (add seen silence) now)))
::
++  file
  |=  [now=@da all=open who=@p =report]
  ^-  open
  =.  all  (fresh now all)
  ?:  ?=(%close -.report)  (~(del by all) who)
  ?>  (lte (met 3 title.room.report) 320)
  =.  watching.room.report  (min 25 watching.room.report)
  (~(put by all) who [room.report now])
::  the fullest first
::
++  list-rooms
  |=  [now=@da all=open]
  ^-  listing
  %+  scag  most
  %+  sort
    %+  turn  ~(tap by (fresh now all))
    |=([host=@p =room seen=@da] [host room])
  |=([a=[@p room] b=[@p room]] (gth watching.a watching.b))
::
++  listing-json
  |=  all=listing
  ^-  json
  :-  %a
  %+  turn  all
  |=  [host=@p =room]
  %-  pairs:enjs:format
  :~  ['host' s+(scot %p host)]
      ['title' s+title.room]
      ['watching' (numb:enjs:format watching.room)]
  ==
::  what the page asks of its own ship
::
+$  ask  $%([%open =room] [%close ~] [%look ~])
++  read-ask
  |=  =json
  ^-  ask
  %.  json
  =,  dejs:format
  (of open+(ot title+so watching+ni ~) close+ul look+ul ~)
--
