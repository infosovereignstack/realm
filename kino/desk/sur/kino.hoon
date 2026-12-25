::  what Kinos tell the discovery ship, and what it tells them
::
|%
::  .watching counts the host too
+$  room      [title=@t watching=@ud]
+$  listing   (list [host=@p =room])
+$  report    $%([%open =room] [%close ~])
--
