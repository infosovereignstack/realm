|%
::  a group: its host and its name
+$  flag   [=ship name=@tas]
::  an app: who publishes it and its desk
+$  place  [=ship =desk]
::
+$  id     @da
+$  say    [who=@p at=@da text=@t]
::  something a ship shares
::
::    .kind is its category. Anyone can make one up by sharing in it.
::    .link says what it opens: https://…, group:~ship/name,
::    app:~ship/desk, ship:~ship or urb://~ship/path
::
+$  post
  $:  =id
      kind=@t
      title=@t
      link=@t
      note=@t
      image=@t
      tags=(list @t)
      via=(unit @p)       ::  who it was first seen from
      limited=?           ::  not for passing on
      plus=(set @p)
      says=(list say)     ::  oldest first
  ==
::  who can see it: anyone who asks, the ships we added to %pals, or those in
::  some of our %pals lists. The names of our lists never leave the ship.
::
+$  audience
  $%  [%all ~]
      [%pals ~]
      [%lists lists=(set @ta)]
  ==
::  sent to the ships that follow us, only when something changes
::
+$  news
  $%  [%posts posts=(list post)]
      [%post =post]
      [%gone =id]
  ==
::  what they send back
::
+$  deed
  $%  [%plus =id on=?]
      [%say =id text=@t]
  ==
::  what we found out from other ships
::
+$  group
  $:  =flag
      title=@t
      about=@t
      image=@t
      cover=@t
      members=@ud
      privacy=?(%public %private %secret)
  ==
+$  app
  $:  =place
      title=@t
      info=@t
      color=@ux
      image=@t
      version=[@ud @ud @ud]
      website=@t
      license=@t
  ==
::  ~: hasn't answered yet
+$  host   [groups=(unit (set flag)) apps=(unit (set place))]
::  a friend of a friend, as that friend knows them: only what anyone may know
::
+$  friend  [who=@p groups=(list group) apps=(list app) posts=(list post)]
::  a question for another ship, asked once and left once it's answered
::  (%posts stays open: that's how we hear news)
::
+$  ask
  $%  [%groups who=@p]
      [%apps who=@p]
      [%app =place]
      [%group =flag]
      [%posts who=@p]
      [%friends who=@p]
  ==
::  what the page asks of its own ship
::
+$  draft
  [kind=@t title=@t link=@t note=@t image=@t tags=(list @t) via=(unit @p) =audience]
+$  prefs  [interests=(list @t) saved=(list @t) hidden=(list @t)]
+$  todo
  $%  [%look ~]
      [%refresh ~]
      [%again who=@p]
      [%groups flags=(list flag)]
      [%share =draft]
      [%drop =id]
      [%plus who=@p =id on=?]
      [%say who=@p =id text=@t]
      [%prefs =prefs]
      [%plus-one on=?]
      [%pal who=@p lists=(set @ta) on=?]
      [%install =place]
      [%join =flag knock=?]
      [%get-pals ~]
  ==
--
