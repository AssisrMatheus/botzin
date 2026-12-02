# Bot 07 unequipped idle

Bot 07’s constructor registers player_root.dsq as root. Its unregistered player_headside.dsq also carries the internal name root. Constructor declarations now take priority when converting shapes. Existing converted assets resolve the idle by DSQ filename. All 27 declared sequences are present, including look and idle for each weapon class.

The real-asset converter regression covers declaration order and the idle clip’s source, duration and loop flag. Loader tests cover older assets and constructor aliases.
