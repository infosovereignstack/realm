::  %kino: serves Kino (watch a video together) at /apps/kino
::
::    The page does the rest from the browser: it finds friends through
::    %trunk, and the film goes straight from the host to each viewer.
::
::    Public Kinos are listed: the page tells its own ship, which tells the
::    discovery ship (see /lib/kino) and asks it for the list. The same
::    agent runs on every ship; only the discovery ship uses .all.
::
/-  kino
/+  default-agent, server, lib=kino
|%
+$  card  card:agent:gall
+$  state-1
  $:  %1
      rooms=listing:kino      ::  the last list we were sent
      fetched=@da
      asked=(unit @da)        ::  waiting for the list since
      all=open:lib
  ==
++  connect
  ^-  card
  [%pass /eyre %arvo %e %connect [~ /apps/kino] %kino]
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
::  a request for kino.js reads /web/kino/js/web-asset
::
++  asset-path
  |=  url=@t
  ^-  (unit [ext=@ta file=path])
  ?:  =(url '/apps/kino/')  `[%html /web/index/html/web-asset]
  =/  line  (parse-request-line:server url)
  ?~  ext.line  ~
  ?.  ?=([%apps %kino ^] site.line)  ~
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
    (go-to '/~/login?redirect=/apps/kino/')
  =/  method  method.request.req
  ?.  ?|(=(method 'GET') =(method 'HEAD'))
    [[405 ~[['allow' 'GET, HEAD']]] ~]
  =/  full=tape  (trip url.request.req)
  =/  query  (find "?" full)
  =/  url=@t  (crip ?~(query full (scag u.query full)))
  ?:  =(url '/apps/kino')  (go-to '/apps/kino/')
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
::
++  tell
  |=  [our=@p =report:kino]
  ^-  card
  [%pass /tell %agent [discovery:lib %kino] %poke %noun !>(report)]
::
++  show
  |=  rooms=listing:kino
  ^-  card
  [%give %fact ~[/page] %json !>((listing-json:lib rooms))]
--
=|  state-1
=*  state  -
^-  agent:gall
|_  =bowl:gall
+*  this  .
    def   ~(. (default-agent this %|) bowl)
++  on-init  [~[connect] this]
++  on-save  !>(state)
++  on-load
  |=  old=vase
  ^-  (quip card _this)
  =.  state  (fall (mole |.(!<(state-1 old))) *state-1)
  [~[connect] this]
++  on-poke
  |=  [=mark =vase]
  ^-  (quip card _this)
  ?+  mark  (on-poke:def mark vase)
      %handle-http-request
    =+  !<([id=@ta req=inbound-request:eyre] vase)
    [(give-simple-payload:app:server id (serve bowl req)) this]
  ::  our own page
  ::
      %json
    ?>  =(our src):bowl
    =/  ask  (read-ask:lib !<(json vase))
    ?-    -.ask
        %open   [~[(tell our.bowl ask)] this]
        %close  [~[(tell our.bowl ask)] this]
        %look
      ?:  (lth now.bowl (add fetched ~s3))  [~[(show rooms)] this]
      =/  look=card  [%pass /look %agent [discovery:lib %kino] %watch /rooms]
      ?~  asked  [~[look] this(asked `now.bowl)]
      ::  still waiting to reach it: another would only wait beside it
      ::
      =/  out  (~(get by wex.bowl) [/look discovery:lib %kino])
      ?:  ?=([~ %| *] out)  `this
      ?:  (lth now.bowl (add u.asked ~m1))  `this
      :_  this(asked `now.bowl)
      ~[[%pass /look %agent [discovery:lib %kino] %leave ~] look]
    ==
  ::  any ship's Kino, telling the discovery ship about itself
  ::
      %noun
    ?>  =(our.bowl discovery:lib)
    =/  =report:kino  ;;(report:kino q.vase)
    `this(all (file:lib now.bowl all src.bowl report))
  ==
++  on-watch
  |=  =path
  ^-  (quip card _this)
  ?+  path  (on-watch:def path)
    [%http-response *]  `this
  ::  the list as we last knew it; the page asks for a newer one
  ::
    [%page ~]
    ?>  =(our src):bowl
    [[%give %fact ~ %json !>((listing-json:lib rooms))]~ this]
  ::
      [%rooms ~]
    ?>  =(our.bowl discovery:lib)
    :_  this
    :~  [%give %fact ~ %noun !>((list-rooms:lib now.bowl all))]
        [%give %kick ~ ~]
    ==
  ==
++  on-leave  on-leave:def
++  on-peek   on-peek:def
++  on-agent
  |=  [=wire =sign:agent:gall]
  ^-  (quip card _this)
  ?+  wire  (on-agent:def wire sign)
    [%tell ~]  `this
  ::
      [%look ~]
    ?+  -.sign  `this
      %watch-ack  ?~(p.sign `this `this(asked ~))
      %kick       `this(asked ~)
        %fact
      =/  new  ((soft listing:kino) q.q.cage.sign)
      ?~  new  `this
      [~[(show u.new)] this(rooms u.new, fetched now.bowl)]
    ==
  ==
++  on-arvo
  |=  [=wire sign=sign-arvo]
  ^-  (quip card _this)
  ?.  ?=([%eyre %bound *] sign)  (on-arvo:def wire sign)
  ~?  !accepted.sign  [dap.bowl %could-not-bind /apps/kino]
  `this
++  on-fail   on-fail:def
--
