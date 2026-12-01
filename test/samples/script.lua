-- Classic Lua 5.1 sample
local M = {}

local function clamp(x, lo, hi)
    if x < lo then return lo elseif x > hi then return hi end
    return x
end

function M.mean(values)
    local sum = 0
    for i = 1, #values do
        sum = sum + values[i]
    end
    return #values > 0 and sum / #values or nil
end

function M:describe(...)
    local parts = { ... }
    local text = [[
long string
spanning lines]]
    print(string.format("%d parts, %s", #parts, text), clamp(#parts, 0, 10))
end

return M
