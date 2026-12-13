::  %pet: Realm Pet.
::
::    Realm draws the pet; this agent keeps what should follow you
::    between computers (its kind, name, colour, mischief level) and
::    carries notes, game invites and chat visits from pet to pet over
::    ames. The pet starts switched off. A ship keeps at most five unread
::    parcels from any one sender, and the last 50 in all. Visits are not
::    stored: they go straight to Realm, which shows the visiting pet only
::    while the message it came about is still unread.
::
/-  pet
/+  default-agent, dbug, server, pet-json
|%
+$  versioned-state
  $%  state-0
  ==
+$  state-0
  $:  %0
      =settings:pet
      inbox=(list note:pet)
      outbox=(list outgoing:pet)
      next=@ud
  ==
+$  card  card:agent:gall
++  default-settings
  ^-  settings:pet
  [%kitty 'Little Kitty' '#151515' %playful | | &]
++  to-profile
  |=  s=settings:pet
  ^-  profile:pet
  [kind.s name.s color.s]
++  trim-profile
  |=  p=profile:pet
  ^-  profile:pet
  [`@tas`(end [3 20] kind.p) (end [3 40] name.p) (end [3 16] color.p)]
++  state-json
  |=  s=state-0
  ^-  json
  (enjs-state:pet-json settings.s inbox.s outbox.s)
++  state-card
  |=  s=state-0
  ^-  card
  [%give %fact ~[/updates] %json !>((state-json s))]
++  page
  ^-  manx
  ;html
    ;head
      ;title: Realm Pet
      ;meta(charset "utf-8");
      ;meta(name "viewport", content "width=device-width, initial-scale=1");
    ==
    ;body(style "font-family: system-ui, sans-serif; max-width: 32rem; margin: 4rem auto; padding: 0 1rem; line-height: 1.5")
      ;h1: Realm Pet
      ;p: Your pet lives on your Realm desktop. Open the Realm Pet tile in Realm to turn it on, name it, and send notes and game invites to friends.
    ==
  ==
--
%-  agent:dbug
=|  state-0
=*  state  -
^-  agent:gall
|_  =bowl:gall
+*  this  .
    def   ~(. (default-agent this %|) bowl)
::
++  on-init
  ^-  (quip card _this)
  :_  this(settings default-settings)
  [%pass /eyre %arvo %e %connect [~ /pet] %pet]~
::
++  on-save  !>(state)
::
++  on-load
  |=  old=vase
  ^-  (quip card _this)
  `this(state !<(versioned-state old))
::
++  on-poke
  |=  [=mark =vase]
  ^-  (quip card _this)
  ?+    mark  (on-poke:def mark vase)
      %handle-http-request
    =+  !<([eyre-id=@ta *] vase)
    :_  this
    (give-simple-payload:app:server eyre-id (manx-response:gen:server page))
  ::
      %pet-action
    =/  act  !<(action:pet vase)
    ?-    -.act
        %deliver
      ?>  visits.settings
      =/  waiting=@ud
        %+  roll  inbox
        |=  [n=note:pet c=@ud]
        ?:(&(=(from.n src.bowl) !seen.n) +(c) c)
      ?>  (lth waiting 5)
      =/  =parcel:pet
        :+  kind.parcel.act
          (end [3 500] text.parcel.act)
        (end [3 40] game.parcel.act)
      ?<  &(=(%note kind.parcel) =('' text.parcel))
      =/  =note:pet  [next src.bowl parcel (trim-profile pet.act) now.bowl |]
      =.  inbox  (scag 50 `(list note:pet)`[note inbox])
      =.  next  +(next)
      [~[(state-card state)] this]
    ::
        %visit-in
      ?>  visits.settings
      =/  jon=json
        (enjs-visit:pet-json src.bowl (end [3 64] club.act) (trim-profile pet.act))
      [[%give %fact ~[/updates] %json !>(jon)]~ this]
    ::
        %set-settings
      ?>  =(src our):bowl
      =.  settings  settings.act
      [~[(state-card state)] this]
    ::
        %send
      ?>  =(src our):bowl
      =/  =parcel:pet
        :+  kind.parcel.act
          (end [3 500] text.parcel.act)
        (end [3 40] game.parcel.act)
      ?<  &(=(%note kind.parcel) =('' text.parcel))
      =/  =outgoing:pet  [next to.act parcel now.bowl %sending]
      =.  outbox  (scag 50 `(list outgoing:pet)`[outgoing outbox])
      =.  next  +(next)
      :_  this
      :~  :*  %pass  /send/(scot %ud id.outgoing)
              %agent  [to.act %pet]
              %poke  %pet-action  !>(`action:pet`[%deliver parcel (to-profile settings)])
          ==
          (state-card state)
      ==
    ::
        %visit
      ?>  =(src our):bowl
      ?.  enabled.settings  `this
      :_  this
      %+  turn  (scag 8 (skip to.act |=(s=@p =(s our.bowl))))
      |=  s=@p
      ^-  card
      :*  %pass  /visit
          %agent  [s %pet]
          %poke  %pet-action  !>(`action:pet`[%visit-in club.act (to-profile settings)])
      ==
    ::
        %seen
      ?>  =(src our):bowl
      =.  inbox
        %+  turn  inbox
        |=(n=note:pet ?.(=(id.n id.act) n n(seen &)))
      [~[(state-card state)] this]
    ::
        %dismiss
      ?>  =(src our):bowl
      =.  inbox  (skip inbox |=(n=note:pet =(id.n id.act)))
      [~[(state-card state)] this]
    ::
        %clear-sent
      ?>  =(src our):bowl
      =.  outbox  ~
      [~[(state-card state)] this]
    ==
  ==
::
++  on-watch
  |=  =path
  ^-  (quip card _this)
  ?+    path  (on-watch:def path)
      [%http-response *]  `this
      [%updates ~]
    ?>  =(src our):bowl
    :_  this
    [%give %fact ~ %json !>((state-json state))]~
  ==
::
++  on-leave  on-leave:def
::
++  on-peek
  |=  =path
  ^-  (unit (unit cage))
  ?+  path  (on-peek:def path)
    [%x %state ~]  ``json+!>((state-json state))
  ==
::
++  on-agent
  |=  [=wire =sign:agent:gall]
  ^-  (quip card _this)
  ?+    wire  (on-agent:def wire sign)
      [%visit ~]  `this
      [%send @ ~]
    ?.  ?=(%poke-ack -.sign)  `this
    =/  sid=@ud  (slav %ud i.t.wire)
    =/  new=status:pet  ?~(p.sign %delivered %failed)
    =.  outbox
      %+  turn  outbox
      |=(o=outgoing:pet ?.(=(id.o sid) o o(status new)))
    [~[(state-card state)] this]
  ==
::
++  on-arvo
  |=  [=wire =sign-arvo]
  ^-  (quip card _this)
  ?+  wire  (on-arvo:def wire sign-arvo)
    [%eyre ~]  `this
  ==
::
++  on-fail  on-fail:def
--
