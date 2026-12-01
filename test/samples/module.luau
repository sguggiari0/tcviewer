--!strict
-- Inventory module: a small Luau sample with types, generics and string interpolation.
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

export type Item = {
    id: number,
    name: string,
    tags: { string }?,
}

type Callback<T> = (item: T, index: number) -> boolean

local Inventory = {}
Inventory.__index = Inventory

local MAX_ITEMS = 0x40
local RATE = 1_000.5e-3

function Inventory.new(owner: Player): Inventory
    local self = setmetatable({}, Inventory)
    self.owner = owner
    self.items = {} :: { Item }
    return self
end

function Inventory:add(item: Item): boolean
    if #self.items >= MAX_ITEMS then
        warn(`Inventory of {self.owner.Name} is full ({#self.items}/{MAX_ITEMS})`)
        return false
    end
    table.insert(self.items, item)
    return true
end

local function filter<T>(list: { T }, predicate: Callback<T>): { T }
    local result = {}
    for index, value in list do
        if not predicate(value, index) then
            continue
        end
        result[#result + 1] = value
    end
    return result
end

--[[ Multi-line comment:
     spawns a part for every rare item. ]]
for _, player in Players:GetPlayers() do
    local inventory = Inventory.new(player)
    inventory:add({ id = 1, name = "Sword", tags = { "rare" } })
    local rare = filter(inventory.items, function(item)
        return item.tags ~= nil and table.find(item.tags, "rare") ~= nil
    end)
    task.spawn(function()
        local part = Instance.new("Part")
        part.Position = Vector3.new(0, 10 * #rare, 0)
        part.Parent = workspace
    end)
end

return Inventory
