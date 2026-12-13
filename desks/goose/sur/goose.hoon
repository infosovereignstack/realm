::  %goose: a goose for the Realm desktop that carries notes between ships
::
|%
+$  mischief  ?(%calm %playful %chaotic)
+$  settings
  $:  name=@t
      color=@t
      =mischief
      enabled=?
      quiet=?
      notes=?
  ==
::  a note another ship's goose brought us
+$  note
  $:  id=@ud
      from=@p
      text=@t
      sent=@da
      seen=?
  ==
+$  status  ?(%sending %delivered %failed)
::  a note we sent
+$  outgoing
  $:  id=@ud
      to=@p
      text=@t
      sent=@da
      =status
  ==
+$  action
  $%  [%set-settings =settings]
      [%send to=@p text=@t]
      [%seen id=@ud]
      [%dismiss id=@ud]
      [%clear-sent ~]
      ::  ship to ship: another goose drops off a note
      [%deliver text=@t]
  ==
--
