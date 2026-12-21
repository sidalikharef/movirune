-- Movirune bundled uosc entry point. Loaded as script name `uosc` so uosc
-- bindings/messages (`uosc/...`) resolve.
local source = debug.getinfo(1, 'S').source or ''
local script_dir = source:match('^@(.*)/[^/]+$')
if not script_dir then
    mp.set_property('user-data/movirune/uosc_error', 'entry-path-unavailable')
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

local ok, err = xpcall(function() dofile(base .. '/main.lua') end, debug.traceback)
if not ok then
    mp.set_property('user-data/movirune/uosc_error', tostring(err):sub(1, 500))
    error(err)
end

-- Load Movirune bridge as a separate script so its key bindings keep the
-- `movirune/*` namespace expected by controls/input.conf.
local bridge = base .. '/movirune.lua'
local ok2, err2 = pcall(function() mp.commandv('load-script', bridge) end)
if not ok2 then
    -- Fallback: run in current context; bindings will be under `uosc/*` but
    -- direct script-message handlers still work and Rust can trigger actions.
    local ok3, err3 = xpcall(function() dofile(bridge) end, debug.traceback)
    if not ok3 then
        mp.set_property('user-data/movirune/uosc_error', tostring(err3):sub(1, 500))
        error(err3)
    end
end

-- Signal readiness only after both uosc core and Movirune bridge loaded.
mp.set_property('user-data/movirune/uosc_ready', '1')
mp.set_property('user-data/movirune/uosc_error', '')
