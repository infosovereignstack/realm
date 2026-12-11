::  lib/groups.hoon: read Tlon %groups state for %spaces
::
::    Reads go through %groups' own versioned JSON scry
::    (/v2/groups, converted by its mark to json) instead of
::    casting its nouns to vendored types, so a %groups upgrade
::    on the ship fails loudly here rather than mis-casting.
::
/-  store=groups
=<  [store .]
=,  store
|%
++  has-groups
  |=  [our=ship now=@da]
  ^-  ?
  .^(? %gu /(scot %p our)/groups/(scot %da now)/$)
::
++  all-groups-json
  |=  [our=ship now=@da]
  ^-  (map @t json)
  ?.  (has-groups our now)  ~
  =/  jon  .^(json %gx /(scot %p our)/groups/(scot %da now)/v2/groups/json)
  ?.  ?=([%o *] jon)  ~
  p.jon
::
++  jget
  |=  [jon=json key=@t]
  ^-  json
  ?.  ?=([%o *] jon)  ~
  (~(gut by p.jon) key ~)
::
++  jstr
  |=  jon=json
  ^-  @t
  ?:(?=([%s *] jon) p.jon '')
::
++  flag-key
  |=  [host=ship name=@tas]
  ^-  @t
  (rap 3 (scot %p host) '/' name ~)
::
++  our-groups
  |=  [our=ship now=@da]
  ^-  (list group-space)
  %+  murn  ~(tap by (all-groups-json our now))
  |=  [key=@t grp=json]
  ^-  (unit group-space)
  =/  parts  (rush key ;~((glue fas) ;~(pfix sig fed:ag) sym))
  ?~  parts  ~
  ?.  =(our -.u.parts)  ~
  =/  meta     (jget grp 'meta')
  =/  title    (jstr (jget meta 'title'))
  =/  image    (jstr (jget meta 'image'))
  =/  privacy  (jstr (jget (jget grp 'admissions') 'privacy'))
  =/  access   ?:(=(privacy 'public') %public %private)
  =/  seats    (jget grp 'seats')
  =/  count=@u  ?:(?=([%o *] seats) ~(wyt by p.seats) 0)
  ?:  =('#' (end 3 image))
    `[our +.u.parts title access '' image count]
  `[our +.u.parts title access image '' count]
::
::  +get-members: ship -> roles, from a group's seats
::
++  get-members
  |=  [rid=[entity=ship name=@tas] our=ship now=@da]
  ^-  (map ship (set @tas))
  =/  grp    (~(gut by (all-groups-json our now)) (flag-key rid) ~)
  =/  seats  (jget grp 'seats')
  ?.  ?=([%o *] seats)  ~
  %-  ~(gas by *(map ship (set @tas)))
  %+  murn  ~(tap by p.seats)
  |=  [who=@t seat=json]
  ^-  (unit [ship (set @tas)])
  =/  her  (slaw %p who)
  ?~  her  ~
  =/  roles  (jget seat 'roles')
  :+  ~  u.her
  ?.  ?=([%a *] roles)  ~
  %-  silt
  %+  murn  p.roles
  |=(r=json ?.(?=([%s *] r) ~ `p.r))
::
::  +seat-action: a %group-action-4 vase that edits seats
::
::    The noun nests in a-groups:v8 of current %groups:
::    [%group flag [%seat ships a-seat]]
::
++  seat-action
  |=  $:  flag=[ship @tas]
          ships=(set ship)
          act=$%([%add ~] [%del ~] [%add-roles roles=(set @tas)] [%del-roles roles=(set @tas)])
      ==
  ^-  cage
  :-  %group-action-4
  !>([%group flag [%seat ships act]])
::
::  JSON
::
++  enjs
  =,  enjs:format
  |%
  ++  view :: encodes for on-peek
    |=  vi=view:store
    ^-  json
    %-  pairs
    :_  ~
    ^-  [cord json]
    :-  -.vi
    ?-  -.vi
      ::
        %group
      (group:encode group.vi)
      ::
        %groups
      (groups:encode groups.vi)
      ::
        %members
      (members:encode members.vi)
    ==
  --
::
++  encode
  =,  enjs:format
  |%
  ++  groups
    |=  grps=(list group-space)
    ^-  json
    %-  pairs
    %+  turn  grps
      |=  grp=group-space
      =/  path  (spat /(scot %p creator.grp)/(scot %tas name.grp))
      [path (group grp)]
  ::
  ++  group
    |=  grp=group-space
    ^-  json
    %-  pairs
    :~  ['creator' s+(scot %p creator.grp)]
        ['path' s+(spat /(scot %p creator.grp)/(scot %tas name.grp))]
        ['name' s+title.grp]
        ['access' s+access.grp]
        ['picture' s+picture.grp]
        ['color' s+color.grp]
        ['memberCount' n+(scot %u member-count.grp)]
    ==
  ::
  ++  members
    |=  mem=(map @p (set @tas))
    ^-  json
    %-  pairs
    %+  turn  ~(tap by mem)
    |=  [her=@p roles=(set @tas)]
    [(scot %p her) (member roles)]
  ::
  ++  member
    |=  roles=(set @tas)
    ^-  json
    =/  rs  (turn ~(tap in roles) (lead %s))
    %-  pairs
    :~  ['primaryRole' s+?:((~(has in roles) %admin) 'admin' 'member')]
        ['status' s+'joined']
        ['alias' s+'']
        ['roles' a+?~(rs [s+'member']~ rs)]
    ==
  --
--
