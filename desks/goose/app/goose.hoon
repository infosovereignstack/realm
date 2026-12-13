::  %goose: settings for your Realm goose, and the notes it carries.
::
::    Realm draws the goose; this agent keeps what should follow you
::    between computers (its name, colour, mischief level) and passes
::    notes from goose to goose over ames. A ship can have at most five
::    unread notes from any one sender, and keeps the last 50.
::
/-  goose
/+  default-agent, dbug, server, goose-json
|%
+$  versioned-state
  $%  state-0
  ==
+$  state-0
  $:  %0
      =settings:goose
      inbox=(list note:goose)
      outbox=(list outgoing:goose)
      next=@ud
  ==
+$  card  card:agent:gall
++  default-settings
  ^-  settings:goose
  ['Goose' '#f4f1e8' %playful & | &]
++  state-json
  |=  s=state-0
  ^-  json
  (enjs-state:goose-json settings.s inbox.s outbox.s)
++  state-card
  |=  s=state-0
  ^-  card
  [%give %fact ~[/updates] %json !>((state-json s))]
++  page
  ^-  manx
  ;html
    ;head
      ;title: Realm Goose
      ;meta(charset "utf-8");
      ;meta(name "viewport", content "width=device-width, initial-scale=1");
    ==
    ;body(style "font-family: system-ui, sans-serif; max-width: 32rem; margin: 4rem auto; padding: 0 1rem; line-height: 1.5")
      ;h1: Realm Goose
      ;p: Your goose lives on your Realm desktop. Open the Goose tile in Realm to name it, set how mischievous it is, and send notes to friends.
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
  [%pass /eyre %arvo %e %connect [~ /goose] %goose]~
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
      %goose-action
    =/  act  !<(action:goose vase)
    ?-    -.act
        %deliver
      ?>  notes.settings
      =/  waiting=@ud
        %+  roll  inbox
        |=  [n=note:goose c=@ud]
        ?:(&(=(from.n src.bowl) !seen.n) +(c) c)
      ?>  (lth waiting 5)
      =/  text=@t  (end [3 500] text.act)
      ?<  =('' text)
      =/  =note:goose  [next src.bowl text now.bowl |]
      =.  inbox  (scag 50 `(list note:goose)`[note inbox])
      =.  next  +(next)
      [~[(state-card state)] this]
    ::
        %set-settings
      ?>  =(src our):bowl
      =.  settings  settings.act
      [~[(state-card state)] this]
    ::
        %send
      ?>  =(src our):bowl
      =/  text=@t  (end [3 500] text.act)
      ?<  =('' text)
      =/  =outgoing:goose  [next to.act text now.bowl %sending]
      =.  outbox  (scag 50 `(list outgoing:goose)`[outgoing outbox])
      =.  next  +(next)
      :_  this
      :~  :*  %pass  /send/(scot %ud id.outgoing)
              %agent  [to.act %goose]
              %poke  %goose-action  !>(`action:goose`[%deliver text])
          ==
          (state-card state)
      ==
    ::
        %seen
      ?>  =(src our):bowl
      =.  inbox
        %+  turn  inbox
        |=(n=note:goose ?.(=(id.n id.act) n n(seen &)))
      [~[(state-card state)] this]
    ::
        %dismiss
      ?>  =(src our):bowl
      =.  inbox  (skip inbox |=(n=note:goose =(id.n id.act)))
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
      [%send @ ~]
    ?.  ?=(%poke-ack -.sign)  `this
    =/  sid=@ud  (slav %ud i.t.wire)
    =/  new=status:goose  ?~(p.sign %delivered %failed)
    =.  outbox
      %+  turn  outbox
      |=(o=outgoing:goose ?.(=(id.o sid) o o(status new)))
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
