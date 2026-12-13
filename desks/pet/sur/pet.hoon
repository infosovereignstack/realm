::  %pet: Realm Pet. Keeps your pet's settings on your ship and carries
::  notes, game invites and visits between ships.
::
|%
+$  mischief  ?(%calm %playful %chaotic)
+$  settings
  $:  kind=@tas
      name=@t
      color=@t
      =mischief
      enabled=?
      quiet=?
      visits=?
  ==
::  how a pet looks on someone else's desktop
+$  profile  [kind=@tas name=@t color=@t]
::  what a pet carries: a note, or an invitation to play a game
+$  parcel  [kind=?(%note %invite) text=@t game=@t]
+$  note
  $:  id=@ud
      from=@p
      =parcel
      pet=profile
      sent=@da
      seen=?
  ==
+$  status  ?(%sending %delivered %failed)
+$  outgoing
  $:  id=@ud
      to=@p
      =parcel
      sent=@da
      =status
  ==
+$  action
  $%  [%set-settings =settings]
      [%send to=@p =parcel]
      ::  we just messaged these ships: our pet goes to tell them
      [%visit to=(list @p) club=@t]
      [%seen id=@ud]
      [%dismiss id=@ud]
      [%clear-sent ~]
      ::  ship to ship
      [%deliver =parcel pet=profile]
      [%visit-in club=@t pet=profile]
  ==
--
