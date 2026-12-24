::  %kino: serves Kino (watch a video together) at /apps/kino
::
::    The page does the rest from the browser: it finds friends through
::    %trunk, and the film goes straight from the host to each viewer.
::
/+  default-agent, server
|%
+$  card  card:agent:gall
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
--
^-  agent:gall
|_  =bowl:gall
+*  this  .
    def   ~(. (default-agent this %|) bowl)
++  on-init  [~[connect] this]
++  on-save  !>(~)
++  on-load  |=(vase [~[connect] this])
++  on-poke
  |=  [=mark =vase]
  ^-  (quip card _this)
  ?.  =(mark %handle-http-request)  (on-poke:def mark vase)
  =+  !<([id=@ta req=inbound-request:eyre] vase)
  [(give-simple-payload:app:server id (serve bowl req)) this]
++  on-watch
  |=  =path
  ^-  (quip card _this)
  ?:  ?=([%http-response *] path)  `this
  (on-watch:def path)
++  on-leave  on-leave:def
++  on-peek   on-peek:def
++  on-agent  on-agent:def
++  on-arvo
  |=  [=wire sign=sign-arvo]
  ^-  (quip card _this)
  ?.  ?=([%eyre %bound *] sign)  (on-arvo:def wire sign)
  ~?  !accepted.sign  [dap.bowl %could-not-bind /apps/kino]
  `this
++  on-fail   on-fail:def
--
