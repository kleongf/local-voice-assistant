## Solving the equation

The roots of $x^2 - 5x + 6 = 0$ are \(x = 2\) and \(x = 3\). It costs $5 and $10 to check.

\[
x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}
\]

```python
def solve(a: float, b: float, c: float) -> tuple[float, float]:
    """Return both real roots, smallest first."""
    root = (b**2 - 4 * a * c) ** 0.5
    return (-b - root) / (2 * a), (-b + root) / (2 * a)  # $5 stays
```

| Root | Check |
| --- | --- |
| 2 | 4 − 10 + 6 = 0 |
| 3 | 9 − 15 + 6 = 0 |

1. **Factor** the left side.
2. Set each factor to `0`.

- A <script>window.hacked = true</script> tag does nothing.
- ![a chart](https://example.com/chart.png)
- Read [the article](https://example.com/article).

> Always check the result.
