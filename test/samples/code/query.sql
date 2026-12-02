-- Top players by inventory value - SQL sample
WITH item_values AS (
    SELECT i.player_id,
           SUM(i.qty * c.unit_price) AS total_value
    FROM   inventory i
    JOIN   catalog   c ON c.item_id = i.item_id
    WHERE  i.updated_at >= CURRENT_DATE - INTERVAL '30 days'
    GROUP  BY i.player_id
)
SELECT p.username,
       iv.total_value,
       RANK() OVER (ORDER BY iv.total_value DESC) AS rank
FROM   item_values iv
JOIN   players p ON p.id = iv.player_id
ORDER  BY rank
LIMIT  10;
