-- Movirune bundled uosc entry point. Loads only the pinned uosc release and the
-- Movirune bridge below; no user configuration or external scripts are loaded.
local source = debug.getinfo(1, 'S').source or ''
local base = source:match('^@(.*)/[^/]+$')
if not base then
    error('Movirune uosc entry point path is unavailable')
end
package.path = base .. '/?.lua;' .. base .. '/lib/?.lua;' .. base .. '/elements/?.lua;' .. package.path
local original_get_script_directory = mp.get_script_directory
if original_get_script_directory then
    mp.get_script_directory = function()
        return original_get_script_directory() or base
    end
end
dofile(base .. '/main.lua')
dofile(base .. '/movirune.lua')
