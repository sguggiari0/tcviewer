--!strict
-- Inventory module - Luau / Roblox sample
local Players = game:GetService("Players")

type Item = { name: string, qty: number }

local Inventory = {}
Inventory.__index = Inventory

function Inventory.new(): typeof(setmetatable({} :: { items: { [string]: Item } }, Inventory))
	return setmetatable({ items = {} }, Inventory)
end

function Inventory:add(name: string, qty: number?)
	local item = self.items[name] or { name = name, qty = 0 }
	item.qty += (qty or 1)
	self.items[name] = item
end

Players.PlayerAdded:Connect(function(player)
	local inv = Inventory.new()
	inv:add("Sword", 1)
	print(`{player.Name} joined with {inv.items.Sword.qty} sword(s)`)
end)

return Inventory
