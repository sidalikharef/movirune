-- Movirune bundled uosc entry point. Loaded as script name `uosc` so uosc
-- bindings/messages (`uosc/...`) resolve. The Movirune bridge is loaded as a
-- separate script so its bindings keep the `movirune/*` namespace.
local source = debug.getinfo(1, 'S').source or ''
local script_dir = source:match('^@(.*)/[^/]+$')
if not script_dir then
    error('Movirune uosc entry point path is unavailable')
end
local base = script_dir .. '/uosc'
package.path = base .. '/?.lua;' .. base .. '/lib/?.lua;' .. base .. '/elements/?.lua;' .. package.path
local original_get_script_directory = mp.get_script_directory
if original_get_script_directory then
    mp.get_script_directory = function()
        return original_get_script_directory() or base
    end
end
dofile(base .. '/main.lua')
mp.commandv('load-script', base .. '/movirune.lua')
