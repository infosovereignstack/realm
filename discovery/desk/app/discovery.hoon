::  %discovery: find apps, groups and more through your %pals
::
::    It's quiet by design. Pals are read from our own %pals, never polled.
::    Another ship is asked only when our page is open, once a day at most,
::    a few ships at a time, with one question until it answers, and the
::    question is left as soon as it's answered. What pals share themselves
::    (/v1/posts) is one open subscription for each, which carries only
::    changes. Only the refresh button asks everyone at once.
::
::    Friends + 1 shows what our pals' friends have, too. Those ships are
::    never asked: a pal who has it on as well passes on what it knows about
::    its friends, and we do the same for it.
::
/-  *discovery
/+  default-agent, dbug, server, lib=discovery
|%
+$  card  card:agent:gall
+$  state-1
  $:  %1
      mine=(map id [=audience =post])
      theirs=(map @p (list post))        ::  newest first
      hosts=(map @p host)
      groups=(map flag group)
      apps=(map place app)
      asked=(map wire @da)               ::  when we last asked what
      queue=(list ask)
      pacing=_|                          ::  a timer for .queue is set
      dirty=(set id)                     ::  ours, changed and not yet sent
      batching=_|                        ::  a timer for .dirty is set
      =prefs
  ==
+$  state-2
  $:  %2
      plus-one=_&                        ::  see our pals' friends, and show ours
      beyond=(map @p (list friend))      ::  what each pal says of its friends
      _+:*state-1
  ==
+$  versioned  $%(state-1 state-2)
++  connect
  ^-  card
  [%pass /eyre %arvo %e %connect [~ /apps/discovery] %discovery]
::
++  content-type
  |=  ext=@ta
  ^-  (unit @t)
  ?+  ext  ~
    %html   `'text/html; charset=utf-8'
    %css    `'text/css; charset=utf-8'
    %js     `'text/javascript; charset=utf-8'
    %ttf    `'font/ttf'
  ==
::  a request for discovery.js reads /web/discovery/js/web-asset
::
++  asset-path
  |=  url=@t
  ^-  (unit [ext=@ta file=path])
  ?:  =(url '/apps/discovery/')  `[%html /web/index/html/web-asset]
  =/  line  (parse-request-line:server url)
  ?~  ext.line  ~
  ?.  ?=([%apps %discovery ^] site.line)  ~
  =/  parts=(list @t)  (snoc `(list @t)`t.t.site.line u.ext.line)
  ?.  (levy parts (sane %ta))  ~
  `[`@ta`u.ext.line :(weld /web (turn parts |=(part=@t `@ta`part)) /web-asset)]
::
++  go-to
  |=  url=@t
  ^-  simple-payload:http
  [[307 ~[['location' url] ['cache-control' 'no-store']]] ~]
::
++  serve
  |=  [=bowl:gall req=inbound-request:eyre]
  ^-  simple-payload:http
  ?.  &(authenticated.req =(our.bowl src.bowl))
    (go-to '/~/login?redirect=/apps/discovery/')
  =/  method  method.request.req
  ?.  ?|(=(method 'GET') =(method 'HEAD'))
    [[405 ~[['allow' 'GET, HEAD']]] ~]
  =/  full=tape  (trip url.request.req)
  =/  query  (find "?" full)
  =/  url=@t  (crip ?~(query full (scag u.query full)))
  ?:  =(url '/apps/discovery')  (go-to '/apps/discovery/')
  =/  asset  (asset-path url)
  ?~  asset  not-found:gen:server
  =/  type  (content-type ext.u.asset)
  ?~  type  not-found:gen:server
  =/  here=path  /[(scot %p our.bowl)]/[q.byk.bowl]/[(scot %da now.bowl)]
  ?.  .^(? %cu (weld here file.u.asset))  not-found:gen:server
  =/  body  .^(octs %cx (weld here file.u.asset))
  :_  ?:(=(method 'HEAD') ~ `body)
  :-  200
  :~  ['content-type' u.type]
      ['x-content-type-options' 'nosniff']
      :-  'cache-control'
      ?+  ext.u.asset  'private, max-age=31536000'
        %html  'no-cache'
      ==
  ==
--
=|  state-2
=*  state  -
^-  agent:gall
%-  agent:dbug
=<
|_  =bowl:gall
+*  this  .
    def   ~(. (default-agent this %|) bowl)
    cor   ~(. +> [bowl ~])
++  on-init
  =^  cards  state  abet:watch-pals:(emit:cor connect)
  [cards this]
++  on-save  !>(state)
++  on-load
  |=  old=vase
  ^-  (quip card _this)
  =/  was  !<(versioned old)
  =.  state
    ?-  -.was
      %2  was
      %1  [%2 & ~ +.was]
    ==
  ::  a timer may have been lost on the way; an extra one does no harm
  ::
  =.  pacing    |
  =.  batching  |
  ::  the new version may be told more about friends' friends: ask again when
  ::  the page is next open
  ::
  =.  asked     (~(gas by *(map wire @da)) (skip ~(tap by asked) |=([=wire @da] ?=([%friends *] wire))))
  =^  cards  state  abet:batch:run:watch-pals:(emit:cor connect)
  [cards this]
++  on-poke
  |=  [=mark =vase]
  ^-  (quip card _this)
  ?+    mark  (on-poke:def mark vase)
      %handle-http-request
    =+  !<([id=@ta req=inbound-request:eyre] vase)
    [(give-simple-payload:app:server id (serve bowl req)) this]
      %json
    ?>  =(our src):bowl
    =^  cards  state  abet:(do:cor (todo:de:lib !<(json vase)))
    [cards this]
      %discovery-deed
    =^  cards  state  abet:(take-deed:cor src.bowl !<(deed vase))
    [cards this]
  ==
++  on-watch
  |=  =path
  ^-  (quip card _this)
  ?+    path  (on-watch:def path)
      [%http-response *]  `this
      [%page ~]
    ?>  =(our src):bowl
    =^  cards  state  abet:greet:cor
    [cards this]
  ::  a ship that follows us: what it may see
  ::
      [%v1 %posts @ ~]
    ?>  =(src.bowl (slav %p i.t.t.path))
    [[%give %fact ~ %discovery-news !>(`news`[%posts (shown-to:cor src.bowl)])]~ this]
  ::  a pal who'd like to know about our friends
  ::
      [%v1 %friends @ ~]
    ?>  =(src.bowl (slav %p i.t.t.path))
    [[%give %fact ~ %discovery-circle !>((circle-for:cor src.bowl))]~ this]
  ==
++  on-agent
  |=  [=wire =sign:agent:gall]
  ^-  (quip card _this)
  =^  cards  state  abet:(hear:cor wire sign)
  [cards this]
++  on-arvo
  |=  [=wire sign=sign-arvo]
  ^-  (quip card _this)
  ?+    wire  (on-arvo:def wire sign)
      [%eyre ~]
    ?.  ?=([%eyre %bound *] sign)  `this
    ~?  !accepted.sign  [dap.bowl %could-not-bind /apps/discovery]
    `this
      [%pace ~]
    =.  pacing  |
    =^  cards  state  abet:run:cor
    [cards this]
      [%batch ~]
    =.  batching  |
    =^  cards  state  abet:send-dirty:cor
    [cards this]
  ==
++  on-leave  on-leave:def
++  on-peek   on-peek:def
++  on-fail   on-fail:def
--
|_  [=bowl:gall cards=(list card)]
++  cor   .
++  abet  [(flop cards) state]
++  emit  |=(=card cor(cards [card cards]))
++  emil  |=(caz=(list card) cor(cards (weld (flop caz) cards)))
++  page
  |=  [what=@t =json]
  (emit %give %fact ~[/page] %json !>((frond:enjs:format what json)))
::
::  ── our own ship ──
::
++  up
  |=  =dude:gall
  .^(? %gu /(scot %p our.bowl)/[dude]/(scot %da now.bowl)/$)
++  records
  ^-  records:lib
  ?.  (up %pals)  *records:lib
  .^(records:lib %gx /(scot %p our.bowl)/pals/(scot %da now.bowl)/noun)
++  pals-json  (pals:en:lib (up %pals) records)
++  watch-pals
  ^+  cor
  ?.  (up %pals)  cor
  %+  roll  `(list @ta)`~[%targets %leeches]
  |=  [what=@ta =_cor]
  ?:  (~(has by wex.bowl) [/pals/[what] our.bowl %pals])  cor
  (emit:cor %pass /pals/[what] %agent [our.bowl %pals] %watch /[what])
::
::  ── asking ──
::
++  want
  |=  [=ask good=@dr]
  ^+  cor
  =/  w  (way:lib our.bowl ask)
  ?:  =(our.bowl p.dock.w)  cor
  ?:  (~(has by wex.bowl) [wire dock]:w)  cor
  ?:  (gth (add good (~(gut by asked) wire.w *@da)) now.bowl)  cor
  ?:  (lien queue |=(a=^ask =(a ask)))  cor
  cor(queue (snoc queue ask))
::  a pal gets one question first, and the rest once it has answered: a ship
::  that's away costs one waiting message, not three
::
++  want-pal
  |=  [who=@p good=@dr]
  (want [%groups who] good)
++  want-rest
  |=  who=@p
  =.  cor  (want [%posts who] ~h1)
  run:(want [%apps who] ~m1)
::  only of a pal we know to have Discovery: its posts reach us
::
++  want-circle
  |=  [who=@p good=@dr]
  ^+  cor
  ?.  plus-one  cor
  =/  w  (way:lib our.bowl [%posts who])
  ?.  ?=([~ %& *] (~(get by wex.bowl) [wire dock]:w))  cor
  (want [%friends who] good)
::  send the next few, then rest
::
++  run
  ^+  cor
  ?:  |(pacing =(~ queue))  cor
  =.  cor  (send-next few:lib)
  ?~  queue  cor
  =.  pacing  &
  (emit %pass /pace %arvo %b %wait (add now.bowl breath:lib))
++  send-next
  |=  most=@ud
  ^+  cor
  =/  now=(list ask)  (scag most queue)
  =.  queue  (slag most queue)
  =.  cor
    %+  roll  now
    |=  [=ask =_cor]
    =/  w  (way:lib our.bowl ask)
    ?:  (~(has by wex.bowl) [wire dock]:w)  cor
    =.  asked.cor  (~(put by asked.cor) wire.w now.bowl)
    (emit:cor %pass wire.w %agent dock.w %watch path.w)
  (page 'waiting' (numb:enjs:format (lent queue)))
++  leave
  |=  [=wire =dock]
  (emit %pass wire %agent dock %leave ~)
::
::  ── the page ──
::
++  greet
  ^+  cor
  =.  cor  watch-pals
  =/  give
    |=  [what=@t =json]
    ^-  card
    [%give %fact ~ %json !>((frond:enjs:format what json))]
  %-  emil
  :~  (give 'pals' pals-json)
      (give 'prefs' (prefs:en:lib prefs))
      (give 'groups' a+(turn ~(val by groups) group:en:lib))
      (give 'apps' a+(turn ~(val by apps) app:en:lib))
      (give 'hosts' a+(turn ~(tap by hosts) host:en:lib))
      (give 'mine' mine-json)
      (give 'posts' a+(turn ~(tap by theirs) posts-json))
      (give 'plusOne' b+plus-one)
      (give 'beyond' a+(turn ~(tap by beyond) beyond:en:lib))
      (give 'waiting' (numb:enjs:format (lent queue)))
      (give 'ready' ~)
  ==
++  mine-json
  ^-  json
  :-  %a
  %+  turn  (sort ~(val by mine) |=([a=[audience =post] b=[audience =post]] (gth id.post.a id.post.b)))
  |=  [=audience =post]
  %-  pairs:enjs:format
  ~[['audience' (audience:en:lib audience)] ['post' (post:en:lib post)]]
++  posts-json
  |=  [who=@p posts=(list post)]
  ^-  json
  %-  pairs:enjs:format
  ~[['ship' (patp:en:lib who)] ['posts' a+(turn posts post:en:lib)]]
++  give-host
  |=  who=@p
  (page 'hosts' a+~[(host:en:lib who (~(gut by hosts) who *host))])
++  give-posts
  |=  who=@p
  (page 'posts' a+~[(posts-json who (~(gut by theirs) who ~))])
::
++  do
  |=  =todo
  ^+  cor
  ?-    -.todo
      %look
    =.  cor  watch-pals
    =.  cor
      %+  roll  ~(tap in ~(key by outgoing:records))
      |=  [who=@p =_cor]
      (want-circle:(want-pal:cor who day:lib) who day:lib)
    run
  ::  every pal, everything, now: the one way to be loud. A question still
  ::  waiting for its answer isn't sent twice.
  ::
      %refresh
    =.  cor    watch-pals
    =.  asked  ~
    =.  cor
      %+  roll  ~(tap in ~(key by outgoing:records))
      |=  [who=@p =_cor]
      =.  cor  (want:cor [%groups who] ~s0)
      =.  cor  (want:cor [%apps who] ~s0)
      =.  cor  (want:cor [%posts who] ~s0)
      (want-circle:cor who ~s0)
    (send-next (lent queue))
  ::  one ship, now
  ::
      %again  run:(want-pal who.todo ~m1)
  ::  groups the page read about in a pal's profile
  ::
      %groups
    =.  cor
      %+  roll  (scag 300 flags.todo)
      |=([=flag =_cor] (want:cor [%group flag] week:lib))
    run
  ::
      %share
    =/  d  draft.todo
    ?>  &(!=('' title.d) !=('' kind.d))
    =/  =post
      %-  trim:lib
      :*  now.bowl
          kind.d  title.d  link.d  note.d  image.d  tags.d  via.d
          !?=(%all -.audience.d)
          ~  ~
      ==
    =.  mine  (~(put by mine) id.post [audience.d post])
    =.  cor  (page 'mine' mine-json)
    (tell audience.d [%post post])
  ::
      %drop
    ?~  got=(~(get by mine) id.todo)  cor
    =.  mine   (~(del by mine) id.todo)
    =.  dirty  (~(del in dirty) id.todo)
    =.  cor  (page 'mine' mine-json)
    (tell audience.u.got [%gone id.todo])
  ::
      %plus  (send who.todo [%plus id.todo on.todo])
      %say   (send who.todo [%say id.todo text.todo])
  ::
      %prefs
    =.  prefs  prefs.todo
    (page 'prefs' (prefs:en:lib prefs))
  ::
      %plus-one
    ?:  =(on.todo plus-one)  cor
    =.  plus-one  on.todo
    =.  beyond    ~
    =.  cor  (page 'plusOne' b+plus-one)
    =.  cor
      %+  roll  ~(tap in ~(key by outgoing:records))
      |=([who=@p =_cor] (want-circle:cor who ~s0))
    run
  ::
      %pal
    ?>  |(!on.todo (levy ~(tap in lists.todo) (sane %ta)))
    =/  =cage
      :-  %pals-command
      ?:  on.todo  !>([%meet who.todo lists.todo])
      !>([%part who.todo lists.todo])
    (emit %pass /pal/(scot %p who.todo) %agent [our.bowl %pals] %poke cage)
  ::
      %install
    =,  place.todo
    (emit %pass /install %agent [our.bowl %hood] %poke %kiln-install !>([desk ship desk]))
  ::
      %get-pals
    (emit %pass /install %agent [our.bowl %hood] %poke %kiln-install !>([%pals ~paldev %pals]))
  ::
      %join
    =/  =cage
      ?:  knock.todo  [%group-knock !>(flag.todo)]
      [%group-join !>([flag.todo &])]
    (emit %pass /join/(scot %p ship.flag.todo)/[name.flag.todo] %agent [our.bowl %groups] %poke cage)
  ==
::
::  ── sharing ──
::
++  may-see
  |=  [who=@p =audience r=records:lib]
  ^-  ?
  ?-  -.audience
    %all    &
    %pals   (~(has by outgoing.r) who)
    %lists  !=(~ (~(int in lists.audience) (~(gut by outgoing.r) who ~)))
  ==
++  shown-to
  |=  who=@p
  ^-  (list post)
  =/  r  records
  %+  scag  100
  %+  sort
    %+  murn  ~(val by mine)
    |=  [=audience =post]
    ?.((may-see who audience r) ~ `post)
  |=([a=post b=post] (gth id.a id.b))
::  what we know about our friends, for a pal: those who are pals with us and
::  we with them. Nothing unless Friends + 1 is on here.
::
++  circle-for
  |=  who=@p
  ^-  (list friend)
  =/  r  records
  ?.  &(plus-one (~(has by outgoing.r) who))  ~
  %+  turn
    %+  scag  ships:most:lib
    %+  skim  ~(tap in ~(key by outgoing.r))
    |=(p=@p &(!=(p who) (~(has in incoming.r) p)))
  |=  p=@p
  ^-  friend
  =/  h  (~(gut by hosts) p *host)
  %-  trim-friend:lib
  :*  p
      %-  open-first:lib
      (murn ~(tap in (fall groups.h ~)) |=(=flag (~(get by groups) flag)))
      (murn ~(tap in (fall apps.h ~)) |=(=place (~(get by apps) place)))
      (skip (~(gut by theirs) p ~) |=(=post limited.post))
  ==
::  to those of our followers who may see it
::
++  tell
  |=  [=audience =news]
  ^+  cor
  =/  r  records
  =/  paths=(list path)
    %+  murn  ~(val by sup.bowl)
    |=  [who=@p =path]
    ?.  ?=([%v1 %posts @ ~] path)  ~
    ?.((may-see who audience r) ~ `path)
  ?~  paths  cor
  (emit %give %fact paths %discovery-news !>(news))
::  +1s and comments go to the ship whose post it is
::
++  send
  |=  [who=@p =deed]
  ^+  cor
  ?:  =(who our.bowl)  (take-deed our.bowl deed)
  (emit %pass /deed %agent [who %discovery] %poke %discovery-deed !>(deed))
++  take-deed
  |=  [who=@p =deed]
  ^+  cor
  =/  [=audience =post]  (~(got by mine) id.deed)
  ?>  |(=(who our.bowl) (may-see who audience records))
  =/  new=^post
    ?-    -.deed
        %plus
      post(plus ?:(on.deed (~(put in plus.post) who) (~(del in plus.post) who)))
        %say
      ?>  &(!=('' text.deed) (lte (met 3 text.deed) 2.000))
      ?>  (lth (lent says.post) 200)
      post(says (snoc says.post [who now.bowl text.deed]))
    ==
  ?:  =(new post)  cor
  =.  mine   (~(put by mine) id.post [audience new])
  =.  dirty  (~(put in dirty) id.post)
  batch:(page 'mine' mine-json)
::  many +1s in a few seconds go out as one
::
++  batch
  ^+  cor
  ?:  |(batching =(~ dirty))  cor
  =.  batching  &
  (emit %pass /batch %arvo %b %wait (add now.bowl ~s5))
++  send-dirty
  ^+  cor
  =/  ids  ~(tap in dirty)
  =.  dirty  ~
  %+  roll  ids
  |=  [=id =_cor]
  ?~  got=(~(get by mine) id)  cor
  (tell:cor audience.u.got [%post post.u.got])
::
::  ── hearing back ──
::
++  hear
  |=  [=wire =sign:agent:gall]
  ^+  cor
  ?+    wire  cor
      [%pals @ ~]
    ?.  ?=(%fact -.sign)  cor
    =/  eff  ((soft $%([%meet who=@p] [%part who=@p] [%near who=@p] [%away who=@p])) q.q.cage.sign)
    ?~  eff  cor
    ::  asked now only if someone's looking, or else when the page opens
    ::
    =?  cor  &(?=(%meet -.u.eff) looking)  run:(want-pal who.u.eff day:lib)
    =?  cor  ?=(%part -.u.eff)  (forget who.u.eff)
    ?.  looking  cor
    (page 'pals' pals-json)
  ::
      [%pal @ ~]
    ?.  ?=(%poke-ack -.sign)  cor
    ::  another list may show them more, or less
    ::
    =.  cor  (refresh (slav %p i.t.wire))
    (page 'pals' pals-json)
  ::
      [%install ~]
    ?.  ?=([%poke-ack ~ *] sign)  cor
    (page 'problem' s+'The app could not be installed.')
  ::
      [%deed ~]
    ?.  ?=([%poke-ack ~ *] sign)  cor
    (page 'problem' s+(cat 3 (scot %p src.bowl) ' did not take that. It may have been removed.'))
  ::
      [%join @ @ ~]
    ?.  ?=(%poke-ack -.sign)  cor
    =/  =flag  [(slav %p i.t.wire) i.t.t.wire]
    ?^  p.sign  (page 'problem' s+'Groups could not join it.')
    (page 'joining' (flag:en:lib flag))
  ::
      [%groups @ ~]
    =/  who  (slav %p i.t.wire)
    ?+    -.sign  cor
        %watch-ack
      ?~  p.sign  cor
      ::  no answer to be had: nothing there
      (keep-groups who ~)
        %fact
      =/  got  ((soft (map flag preview:lib)) q.q.cage.sign)
      =.  cor  (keep-groups who ?~(got ~ (scag 200 ~(val by u.got))))
      (leave wire [who %groups])
    ==
  ::
      [%apps @ ~]
    =/  who  (slav %p i.t.wire)
    ?+    -.sign  cor
        %watch-ack
      ?~  p.sign  cor
      (keep-apps who ~)
        %fact
      =/  got  ((soft alliance:lib) q.q.cage.sign)
      =.  cor  (leave wire [who %treaty])
      (keep-apps who ?~(got ~ (scag 60 ~(tap in init.u.got))))
    ==
  ::
      [%app @ @ ~]
    ?.  ?=(%fact -.sign)  cor
    =/  =place  [(slav %p i.t.wire) i.t.t.wire]
    =.  cor  (leave wire [ship.place %treaty])
    =/  got  ((soft treaty:lib) q.q.cage.sign)
    ?~  got  cor
    ?.  =(place [ship desk]:u.got)  cor
    =/  new  (to-app:lib u.got)
    ?:  =(`new (~(get by apps) place))  cor
    =.  apps  (~(put by apps) place new)
    (page 'apps' a+~[(app:en:lib new)])
  ::
      [%group @ @ ~]
    ?.  ?=(%fact -.sign)  cor
    =/  =flag  [(slav %p i.t.wire) i.t.t.wire]
    =.  cor  (leave wire [ship.flag %groups])
    =/  got  ((soft (unit preview:lib)) q.q.cage.sign)
    ?.  ?=([~ ~ *] got)  cor
    ?.  &(=(flag flag.u.u.got) !=(%secret privacy.u.u.got))  cor
    =/  new  (to-group:lib u.u.got)
    =.  groups  (~(put by groups) flag new)
    (page 'groups' a+~[(group:en:lib new)])
  ::
      [%posts @ ~]
    =/  who  (slav %p i.t.wire)
    ?.  ?=(%fact -.sign)  cor
    =/  got  ((soft news) q.q.cage.sign)
    ?~  got  cor
    =/  was=(list post)  (~(gut by theirs) who ~)
    =/  now=(list post)
      ?-    -.u.got
          %posts  (turn posts.u.got trim:lib)
          %gone   (skip was |=(p=post =(id.p id.u.got)))
          %post
        =/  new  (trim:lib post.u.got)
        ?.  (lien was |=(p=post =(id.p id.new)))  [new was]
        (turn was |=(p=post ?:(=(id.p id.new) new p)))
      ==
    =.  theirs
      ?~  now  (~(del by theirs) who)
      (~(put by theirs) who (scag 100 `(list post)`now))
    run:(want-circle:(give-posts who) who day:lib)
  ::
      [%friends @ ~]
    =/  who  (slav %p i.t.wire)
    ::  an older Discovery, which can't say: in an hour it may have updated
    ::
    ?:  ?=([%watch-ack ~ *] sign)
      cor(asked (~(put by asked) wire (sub now.bowl (sub day:lib ~h1))))
    ?.  ?=(%fact -.sign)  cor
    =.  cor  (leave wire [who %discovery])
    ?.  plus-one  cor
    =/  got  ((soft (list friend)) q.q.cage.sign)
    =/  new=(list friend)
      %+  turn  (scag ships:most:lib (fall got ~))
      trim-friend:lib
    (keep-circle who (skip new |=(f=friend =(who.f our.bowl))))
  ==
++  looking
  (lien ~(val by sup.bowl) |=([@p =path] =(/page path)))
++  keep-groups
  |=  [who=@p got=(list preview:lib)]
  ^+  cor
  ::  a ship speaks only for the groups it hosts
  ::
  =/  new
    %+  murn  got
    |=  p=preview:lib
    ?.(&(=(who ship.flag.p) !=(%secret privacy.p)) ~ `(to-group:lib p))
  =/  h  (~(gut by hosts) who *host)
  =.  hosts  (~(put by hosts) who h(groups `(silt (turn new |=(g=group flag.g)))))
  =.  groups  (~(gas by groups) (turn new |=(g=group [flag.g g])))
  =?  cor  ?=(^ new)
    (page 'groups' a+(turn new group:en:lib))
  (want-rest:(give-host who) who)
++  keep-circle
  |=  [who=@p new=(list friend)]
  ^+  cor
  ?:  =(new (~(gut by beyond) who ~))  cor
  =.  beyond  ?~(new (~(del by beyond) who) (~(put by beyond) who new))
  (page 'beyond' a+~[(beyond:en:lib who new)])
++  keep-apps
  |=  [who=@p got=(list place)]
  ^+  cor
  =/  h  (~(gut by hosts) who *host)
  =.  hosts  (~(put by hosts) who h(apps `(silt got)))
  =.  cor
    %+  roll  got
    |=([=place =_cor] (want:cor [%app place] week:lib))
  run:(give-host who)
::  what a follower may see has changed
::
++  refresh
  |=  who=@p
  ^+  cor
  =/  mail=path  /v1/posts/(scot %p who)
  ?.  (lien ~(val by sup.bowl) |=([p=@p =path] =(mail path)))  cor
  (emit %give %fact ~[mail] %discovery-news !>(`news`[%posts (shown-to who)]))
::  no longer a pal: stop hearing from them, and send them what's still theirs
::  to see
::
++  forget
  |=  who=@p
  ^+  cor
  =.  theirs  (~(del by theirs) who)
  =.  hosts   (~(del by hosts) who)
  =.  cor     (keep-circle who ~)
  =.  asked
    %-  ~(rep in `(set wire)`(silt `(list wire)`~[/posts/(scot %p who) /friends/(scot %p who) /groups/(scot %p who) /apps/(scot %p who)]))
    |=([=wire a=_asked] (~(del by a) wire))
  =.  queue  (skip queue |=(=ask &(?=(?(%groups %apps %posts %friends) -.ask) =(who who.ask))))
  =.  cor  (refresh who)
  =.  cor  (page 'gone' (patp:en:lib who))
  =/  w  (way:lib our.bowl [%posts who])
  ?.  (~(has by wex.bowl) [wire dock]:w)  cor
  (leave wire.w dock.w)
--
