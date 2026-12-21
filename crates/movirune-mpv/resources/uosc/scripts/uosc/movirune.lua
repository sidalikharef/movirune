-- Movirune bridge for bundled uosc. Native callbacks are delivered through
-- mpv's user-data property and consumed by the Rust host; no shell commands run.
local function emit(action)
    mp.set_property('user-data/movirune/action', action)
end

local function clean(value)
    return tostring(value or ''):gsub('[%c\t\n]', ' '):sub(1, 180)
end

local function json(value)
    local escaped = tostring(value or ''):gsub('\\', '\\\\'):gsub('"', '\\"'):gsub('[%c]', ' ')
    return '"' .. escaped .. '"'
end

local function open_menu(kind, title, items, opts)
    local parts = {}
    for _, item in ipairs(items) do
        parts[#parts + 1] = '{"title":' .. json(item.title) ..
            ',"value":' .. json(item.value) ..
            (item.hint and ',"hint":' .. json(item.hint) or '') ..
            (item.active and ',"active":true' or '') ..
            (item.bold and ',"bold":true' or '') .. '}'
    end
    local payload = '{"type":' .. json(kind) .. ',"title":' .. json(title) ..
        (opts and opts.footnote and ',"footnote":' .. json(opts.footnote) or '') ..
        ',"items":[' .. table.concat(parts, ',') .. '],"search_style":"on_demand","search_submenus":true}'
    local parsed = utils and utils.parse_json and utils.parse_json(payload) or nil
    if parsed and open_command_menu then
        open_command_menu(parsed, {})
    else
        mp.commandv('script-message-to', 'uosc', 'open-menu', payload)
    end
end

local function menu_is_open()
    local menu = Elements and Elements.menu
    return menu and menu:is_alive() or false
end

local function close_menu()
    if menu_is_open() then
        mp.commandv('script-message-to', 'uosc', 'close-menu', 'movirune-main')
        mp.commandv('script-message-to', 'uosc', 'close-menu', 'movirune-episodes')
        mp.commandv('script-message-to', 'uosc', 'close-menu', 'movirune-channels')
        mp.commandv('script-message-to', 'uosc', 'close-menu', 'movirune-diagnostics')
        mp.commandv('script-message-to', 'uosc', 'close-menu', 'movirune-remote-subtitles')
        mp.commandv('script-message-to', 'uosc', 'close-menu', 'movirune-quality')
        return true
    end
    return false
end

local function lines(property)
    local raw = mp.get_property('user-data/movirune/' .. property) or ''
    local result = {}
    for line in raw:gmatch('[^\n]+') do
        local index, current, label = line:match('^([^\t]+)\t([01])\t(.+)$')
        if index then result[#result + 1] = {index = index, current = current == '1', label = label} end
    end
    return result
end

local function main_menu()
    local items = {
        {title = 'Back to title', value = 'script-binding movirune/back', hint = 'Esc'},
        {title = 'Change source', value = 'script-binding movirune/change-source'},
        {title = 'Quality / resolution', value = 'script-binding movirune/quality'},
    }
    if #lines('episodes') > 0 then
        items[#items + 1] = {title = 'Episodes', value = 'script-binding movirune/episodes'}
    end
    if #lines('channels') > 1 then
        items[#items + 1] = {title = 'Live TV channels', value = 'script-binding movirune/live-channels'}
    end
    items[#items + 1] = {title = 'Audio tracks', value = 'script-binding uosc/audio'}
    items[#items + 1] = {title = 'Subtitles', value = 'script-binding uosc/subtitles'}
    items[#items + 1] = {title = 'Load local subtitle…', value = 'script-binding movirune/subtitle-local'}
    if #lines('remote_subtitles') > 0 then
        items[#items + 1] = {title = 'Remote subtitles', value = 'script-binding movirune/subtitle-remote'}
    end
    items[#items + 1] = {title = 'Playback diagnostics', value = 'script-binding movirune/diagnostics'}
    items[#items + 1] = {title = 'Sync progress', value = 'script-binding movirune/sync-progress'}
    items[#items + 1] = {title = 'Fullscreen', value = 'cycle fullscreen'}
    open_menu('movirune-main', 'Movirune', items)
end

local function episodes_menu()
    local items = {}
    for _, item in ipairs(lines('episodes')) do
        local hint = item.current and 'Current' or nil
        items[#items + 1] = {
            title = clean(item.label), hint = hint, active = item.current,
            value = 'script-binding movirune/episode-select ' .. item.index,
        }
    end
    if #items == 0 then
        mp.osd_message('No episodes available', 2)
        return
    end
    open_menu('movirune-episodes', 'Episodes', items, {footnote = 'Type to search episodes'})
end

local function channels_menu()
    local items = {}
    for _, item in ipairs(lines('channels')) do
        items[#items + 1] = {
            title = clean(item.label), hint = item.current and 'Current' or nil, active = item.current,
            value = 'script-binding movirune/channel-select ' .. item.index,
        }
    end
    if #items == 0 then
        mp.osd_message('No channels available', 2)
        return
    end
    open_menu('movirune-channels', 'Live TV', items, {footnote = 'Type to search channels'})
end

local function diagnostics_menu()
    local raw = mp.get_property('user-data/movirune/diagnostics') or ''
    local items = {}
    for line in raw:gmatch('[^\n]+') do
        if #line > 0 then items[#items + 1] = {title = clean(line), value = 'ignore'} end
    end
    if #items == 0 then items[#items + 1] = {title = 'Diagnostics unavailable', value = 'ignore'} end
    items[#items + 1] = {title = 'Copy diagnostics', value = 'script-binding movirune/copy-diagnostics', bold = true}
    open_menu('movirune-diagnostics', 'Playback diagnostics', items)
end

local function remote_subtitle_menu()
    local items = {}
    for _, item in ipairs(lines('remote_subtitles')) do
        items[#items + 1] = {
            title = clean(item.label),
            value = 'script-binding movirune/remote-subtitle-select ' .. item.index,
        }
    end
    if #items == 0 then mp.osd_message('No remote subtitles available', 2); return end
    open_menu('movirune-remote-subtitles', 'Remote subtitles', items)
end

local function quality_menu()
    local width = mp.get_property_number('width', 0)
    local height = mp.get_property_number('height', 0)
    local fps = mp.get_property_number('container-fps', 0)
    local codec = mp.get_property('video-codec') or ''
    local hw = mp.get_property('hwdec-current') or 'no'
    local current = 'Unknown resolution'
    if width > 0 and height > 0 then
        current = string.format('%dx%d', width, height)
        if fps and fps > 0 then current = current .. string.format(' %.3g fps', fps) end
    end
    local items = {
        {title = 'Current: ' .. current, value = 'ignore', active = true, hint = clean(hw)},
    }
    if codec ~= '' then items[#items + 1] = {title = 'Codec: ' .. clean(codec), value = 'ignore'} end
    items[#items + 1] = {title = 'Stream quality (adaptive)', value = 'script-binding uosc/stream-quality', hint = 'HLS/DASH when available'}
    items[#items + 1] = {title = 'Change source…', value = 'script-binding movirune/change-source', hint = 'Same title/episode'}
    items[#items + 1] = {title = 'Video settings', value = 'script-binding uosc/video'}
    open_menu('movirune-quality', 'Quality / resolution', items, {footnote = 'Shows actual decoded quality. Source changes preserve position.'})
end

local function arg_binding(handler)
    return function(input)
        if type(input) == 'table' then
            if input.canceled then return end
            if input.event and input.event ~= 'press' and input.event ~= 'down' then return end
            handler(input.arg)
        else
            handler(input)
        end
    end
end

mp.add_key_binding(nil, 'menu', main_menu)
mp.add_key_binding(nil, 'back', function() emit('back') end)
mp.add_key_binding(nil, 'escape', function()
    if close_menu() then return end
    if mp.get_property_bool('fullscreen', false) then
        mp.set_property_bool('fullscreen', false)
        return
    end
    emit('back')
end)
mp.add_key_binding(nil, 'change-source', function() emit('changeSource') end)
mp.add_key_binding(nil, 'previous-episode', function() emit('prevEpisode') end)
mp.add_key_binding(nil, 'next-episode', function() emit('nextEpisode') end)
mp.add_key_binding(nil, 'episodes', episodes_menu)
mp.add_key_binding(nil, 'episode-select', arg_binding(function(arg) emit('episode:' .. tostring(arg or '')) end), { complex = true })
mp.add_key_binding(nil, 'live-channels', channels_menu)
mp.add_key_binding(nil, 'channel-select', arg_binding(function(arg) emit('channel:' .. tostring(arg or '')) end), { complex = true })
mp.add_key_binding(nil, 'diagnostics', diagnostics_menu)
mp.add_key_binding(nil, 'copy-diagnostics', function() emit('copyDiagnostics') end)
mp.add_key_binding(nil, 'subtitle-local', function() emit('loadSubtitle') end)
mp.add_key_binding(nil, 'subtitle-remote', remote_subtitle_menu)
mp.add_key_binding(nil, 'remote-subtitle-select', arg_binding(function(arg) emit('remoteSubtitle:' .. tostring(arg or '')) end), { complex = true })
mp.add_key_binding(nil, 'sync-progress', function() emit('syncProgress') end)
mp.add_key_binding(nil, 'prev-channel', function() emit('prevChannel') end)
mp.add_key_binding(nil, 'next-channel', function() emit('nextChannel') end)
mp.add_key_binding(nil, 'quality', quality_menu)
