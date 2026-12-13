/-  *goose
|%
++  enjs-state
  |=  [=settings inbox=(list note) outbox=(list outgoing)]
  ^-  json
  =,  enjs:format
  %-  pairs
  :~  settings+(enjs-settings settings)
      inbox+a+(turn inbox enjs-note)
      outbox+a+(turn outbox enjs-outgoing)
  ==
::
++  enjs-settings
  |=  set=settings
  ^-  json
  =,  enjs:format
  %-  pairs
  :~  name+s+name.set
      color+s+color.set
      mischief+s+mischief.set
      enabled+b+enabled.set
      quiet+b+quiet.set
      notes+b+notes.set
  ==
::
++  enjs-note
  |=  n=note
  ^-  json
  =,  enjs:format
  %-  pairs
  :~  id+(numb id.n)
      from+s+(scot %p from.n)
      text+s+text.n
      sent+(time sent.n)
      seen+b+seen.n
  ==
::
++  enjs-outgoing
  |=  o=outgoing
  ^-  json
  =,  enjs:format
  %-  pairs
  :~  id+(numb id.o)
      to+s+(scot %p to.o)
      text+s+text.o
      sent+(time sent.o)
      status+s+status.o
  ==
::
++  dejs-action
  |=  jon=json
  ^-  action
  =,  dejs:format
  %.  jon
  %-  of
  :~  set-settings+dejs-settings
      send+(ot ~[to+(se %p) text+so])
      seen+ni
      dismiss+ni
      clear-sent+ul
  ==
::
++  dejs-settings
  =,  dejs:format
  %-  ot
  :~  name+so
      color+so
      mischief+(cu |=(t=@t ;;(mischief t)) so)
      enabled+bo
      quiet+bo
      notes+bo
  ==
--
