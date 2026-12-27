/-  *discovery, docket
|%
::  how long an answer is good for
::
++  day      ~d1
++  week     ~d7
::  ask this many ships, then wait, then the next
::
++  few      6
++  breath   ~s2
::
::  what other agents send, as far as we read it
::
+$  records
  [outgoing=(map @p (set @ta)) incoming=(set @p) receipts=(map @p ?)]
+$  preview
  $:  =flag
      meta=[title=@t description=@t image=@t cover=@t]
      time=@da
      member-count=@ud
      privacy=?(%public %private %secret)
  ==
+$  alliance  [%ini init=(set place)]
+$  treaty    [=ship =desk =case hash=@uv =docket:docket]
::
++  cut
  |=  [most=@ud text=@t]
  ^-  @t
  (end [3 most] text)
::
++  to-group
  |=  p=preview
  ^-  group
  :*  flag.p
      (cut 200 title.meta.p)
      (cut 2.000 description.meta.p)
      (cut 2.000 image.meta.p)
      (cut 2.000 cover.meta.p)
      member-count.p
      privacy.p
  ==
++  to-app
  |=  t=treaty
  ^-  app
  =/  pic=(unit @t)  image.docket.t
  =,  docket.t
  :*  [ship.t desk.t]
      (cut 200 title)
      (cut 2.000 info)
      color
      ::  a tile kept in the docket itself can be long, but not endless
      ?~(pic '' ?:((gth (met 3 u.pic) 200.000) '' u.pic))
      version
      (cut 500 website)
      (cut 100 license)
  ==
::  a post from outside, cut to size
::
++  trim
  |=  p=post
  ^-  post
  %_  p
    kind   (cut 32 kind.p)
    title  (cut 300 title.p)
    link   (cut 2.000 link.p)
    note   (cut 4.000 note.p)
    image  (cut 2.000 image.p)
    tags   (turn (scag 12 tags.p) |=(t=@t (cut 40 t)))
    says   (turn (scag 200 says.p) |=(s=say s(text (cut 2.000 text.s))))
  ==
::
::  what we pass on about a friend: what anyone who asks it may know (never
::  secret groups), and no tile that is long
::
++  most  [ships=100 things=10]
::  the ones anyone can join first, as there's room for only a few
::
++  open-first
  |=  groups=(list group)
  ^-  (list group)
  =/  open  |=(g=group =(%public privacy.g))
  (weld (skim groups open) (skip groups open))
++  lite
  |=  a=app
  ^-  app
  a(image ?:((gth (met 3 image.a) 4.000) '' image.a))
::  the same, from outside
::
++  trim-friend
  |=  f=friend
  ^-  friend
  :*  who.f
    ::
      %+  murn  (scag things:most groups.f)
      |=  g=group
      ?.  &(=(who.f ship.flag.g) !=(%secret privacy.g))  ~
      %-  some
      %_  g
        title  (cut 200 title.g)
        about  (cut 2.000 about.g)
        image  (cut 2.000 image.g)
        cover  (cut 2.000 cover.g)
      ==
    ::
      %+  turn  (scag things:most apps.f)
      |=  a=app
      %-  lite
      %_  a
        title    (cut 200 title.a)
        info     (cut 2.000 info.a)
        website  (cut 500 website.a)
        license  (cut 100 license.a)
      ==
    ::
      (turn (skip (scag things:most posts.f) |=(p=post limited.p)) trim)
  ==
::
++  way
  |=  [our=@p =ask]
  ^-  [=wire =dock =path]
  ?-    -.ask
      %groups
    [/groups/(scot %p who.ask) [who.ask %groups] /server/groups/index]
      %apps
    [/apps/(scot %p who.ask) [who.ask %treaty] /alliance]
      %app
    =/  end=path  /(scot %p ship.place.ask)/[desk.place.ask]
    [[%app end] [ship.place.ask %treaty] [%treaty end]]
      %group
    =/  end=path  /(scot %p ship.flag.ask)/[name.flag.ask]
    :+  [%group end]
      [ship.flag.ask %groups]
    :(weld /server/groups end /preview)
      %posts
    [/posts/(scot %p who.ask) [who.ask %discovery] /v1/posts/(scot %p our)]
      %friends
    [/friends/(scot %p who.ask) [who.ask %discovery] /v1/friends/(scot %p our)]
  ==
::
++  en
  =,  enjs:format
  |%
  ++  patp   |=(p=@p s+(scot %p p))
  ++  flag   |=(f=^flag `json`s+(rap 3 (scot %p ship.f) '/' name.f ~))
  ++  place  |=(p=^place `json`s+(rap 3 (scot %p ship.p) '/' desk.p ~))
  ++  cords  |=(l=(list @t) `json`a+(turn l |=(t=@t s+t)))
  ++  post
    |=  p=^post
    ^-  json
    %-  pairs
    :~  id+s+(scot %da id.p)
        at+(time id.p)
        kind+s+kind.p
        title+s+title.p
        link+s+link.p
        note+s+note.p
        image+s+image.p
        tags+(cords tags.p)
        via+?~(via.p ~ (patp u.via.p))
        limited+b+limited.p
        plus+a+(turn ~(tap in plus.p) patp)
        :-  %says
        :-  %a
        %+  turn  says.p
        |=  s=say
        (pairs who+(patp who.s) at+(time at.s) text+s+text.s ~)
    ==
  ++  audience
    |=  a=^audience
    ^-  json
    ?-  -.a
      %all    s+'all'
      %pals   s+'pals'
      %lists  (cords ~(tap in lists.a))
    ==
  ++  group
    |=  g=^group
    ^-  json
    %-  pairs
    :~  flag+(flag flag.g)
        title+s+title.g
        about+s+about.g
        image+s+image.g
        cover+s+cover.g
        members+(numb members.g)
        privacy+s+privacy.g
    ==
  ++  app
    |=  a=^app
    ^-  json
    =/  [x=@ud y=@ud z=@ud]  version.a
    %-  pairs
    :~  place+(place place.a)
        title+s+title.a
        info+s+info.a
        color+s+(crip ((x-co:co 6) color.a))
        image+s+image.a
        version+a+~[(numb x) (numb y) (numb z)]
        website+s+website.a
        license+s+license.a
    ==
  ++  host
    |=  [who=@p h=^host]
    ^-  json
    %-  pairs
    :~  ship+(patp who)
        groups+?~(groups.h ~ a+(turn ~(tap in u.groups.h) flag))
        apps+?~(apps.h ~ a+(turn ~(tap in u.apps.h) place))
    ==
  ::  what one pal said about its friends
  ::
  ++  beyond
    |=  [via=@p l=(list friend)]
    ^-  json
    %-  pairs
    :~  via+(patp via)
        :-  %friends
        :-  %a
        %+  turn  l
        |=  f=friend
        %-  pairs
        :~  ship+(patp who.f)
            groups+a+(turn groups.f group)
            apps+a+(turn apps.f app)
            posts+a+(turn posts.f post)
        ==
    ==
  ++  prefs
    |=  p=^prefs
    ^-  json
    %-  pairs
    :~  interests+(cords interests.p)
        saved+(cords saved.p)
        hidden+(cords hidden.p)
    ==
  ++  pals
    |=  [up=? r=records]
    ^-  json
    %-  pairs
    :~  up+b+up
        :-  %pals
        :-  %a
        %+  turn  ~(tap by outgoing.r)
        |=  [who=@p lists=(set @ta)]
        %-  pairs
        :~  ship+(patp who)
            lists+a+(turn ~(tap in lists) |=(l=@ta s+l))
            mutual+b+(~(has in incoming.r) who)
        ==
        :-  %leeches
        :-  %a
        %+  murn  ~(tap in incoming.r)
        |=(who=@p ?:((~(has by outgoing.r) who) ~ `(patp who)))
    ==
  --
::
++  de
  =,  dejs:format
  |%
  ++  todo
    |=  =json
    ^-  ^todo
    %.  json
    %-  of
    :~  look+ul
        refresh+ul
        again+patp
        groups+(ar flag)
        :-  %share
        %-  ot
        :~  kind+so
            title+so
            link+so
            note+so
            image+so
            tags+(ar so)
            via+(mu patp)
            audience+(of all+ul pals+ul lists+lists ~)
        ==
        drop+(se %da)
        plus+(ot ship+patp id+(se %da) on+bo ~)
        say+(ot ship+patp id+(se %da) text+so ~)
        prefs+(ot interests+(ar so) saved+(ar so) hidden+(ar so) ~)
        plus-one+bo
        pal+(ot ship+patp lists+lists on+bo ~)
        install+place
        join+(ot flag+flag knock+bo ~)
        get-pals+ul
    ==
  ++  patp   (se %p)
  ++  lists  (as (cu |=(t=@t `@ta`t) so))
  ++  flag   (su ;~((glue fas) ;~(pfix sig fed:ag) sym))
  ++  place  flag
  --
--
