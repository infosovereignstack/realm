/-  *pet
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
  :~  kind+s+kind.set
      name+s+name.set
      color+s+color.set
      mischief+s+mischief.set
      enabled+b+enabled.set
      quiet+b+quiet.set
      visits+b+visits.set
  ==
::
++  enjs-profile
  |=  p=profile
  ^-  json
  =,  enjs:format
  (pairs ~[kind+s+kind.p name+s+name.p color+s+color.p])
::
++  enjs-note
  |=  n=note
  ^-  json
  =,  enjs:format
  %-  pairs
  :~  id+(numb id.n)
      from+s+(scot %p from.n)
      kind+s+kind.parcel.n
      text+s+text.parcel.n
      game+s+game.parcel.n
      pet+(enjs-profile pet.n)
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
      kind+s+kind.parcel.o
      text+s+text.parcel.o
      game+s+game.parcel.o
      sent+(time sent.o)
      status+s+status.o
  ==
::
++  enjs-visit
  |=  [from=@p club=@t pet=profile]
  ^-  json
  =,  enjs:format
  %+  frond  %visit
  (pairs ~[from+s+(scot %p from) club+s+club pet+(enjs-profile pet)])
::
++  dejs-action
  |=  jon=json
  ^-  action
  =,  dejs:format
  %.  jon
  %-  of
  :~  set-settings+dejs-settings
      send+(ot ~[to+(se %p) parcel+dejs-parcel])
      visit+(ot ~[to+(ar (se %p)) club+so])
      seen+ni
      dismiss+ni
      clear-sent+ul
  ==
::
++  dejs-parcel
  =,  dejs:format
  %-  ot
  :~  kind+(cu |=(t=@t ;;(?(%note %invite) t)) so)
      text+so
      game+so
  ==
::
++  dejs-settings
  =,  dejs:format
  %-  ot
  :~  kind+(cu |=(t=@t ;;(@tas t)) so)
      name+so
      color+so
      mischief+(cu |=(t=@t ;;(mischief t)) so)
      enabled+bo
      quiet+bo
      visits+bo
  ==
--
