"""Writes fixtures.json: DataFrame results from pandas (group-by, sort,
pivot, crossing) and Polars (joins). Run with `python3 generate.py`."""

import json
import math

import pandas as pd
import polars as pl


def clean(values):
    out = []
    for v in values:
        if v is None or v is pd.NA or (isinstance(v, float) and math.isnan(v)):
            out.append(None)
        elif hasattr(v, "item"):
            out.append(v.item())
        else:
            out.append(v)
    return out


people = {
    "state": {"type": "categorical", "values": ["VIC", "NSW", "VIC", None, "QLD", "NSW", "VIC", None, "QLD", "NSW", "TAS"]},
    "age": {"type": "i32", "values": [1, 2, 1, 2, None, 2, 3, 1, 3, None, 1]},
    "votes": {"type": "f64", "values": [10.5, None, 3.0, 7.0, 2.5, 8.0, None, 1.0, 4.0, 6.0, None]},
}


def pandas_frame(spec):
    columns = {}
    for name, column in spec.items():
        if column["type"] == "categorical":
            columns[name] = pd.Series(column["values"], dtype="category")
        elif column["type"] == "f64":
            columns[name] = pd.Series(column["values"], dtype="float64")
        else:
            columns[name] = pd.Series(column["values"], dtype="Int32")
    return pd.DataFrame(columns)


df = pandas_frame(people)

AGGS = {
    "count": "count",
    "size": "size",
    "sum": "sum",
    "mean": "mean",
    "min": "min",
    "max": "max",
    "first": "first",
    "last": "last",
    "var": "var",
    "std": "std",
}


def group_by(keys, aggs, null_keys):
    grouped = df.groupby(keys, dropna=null_keys == "drop", sort=True, observed=True)
    out = grouped.agg(**{name: (column if op != "size" else keys[0], AGGS[op]) for name, (op, column) in aggs.items()}).reset_index()
    if any(op == "size" for op, _ in aggs.values()):
        sizes = grouped.size().reset_index(name="__size")
        for name, (op, _) in aggs.items():
            if op == "size":
                out[name] = sizes["__size"].values
    return {
        "keys": keys,
        "aggregations": {name: [op, column] for name, (op, column) in aggs.items()},
        "nullKeys": null_keys,
        "expected": [[name, clean(out[name].tolist())] for name in [*keys, *aggs]],
    }


every = {op: (op, "votes") for op in AGGS if op != "size"} | {"size": ("size", None)}
group_bys = [
    group_by(["state"], every, "drop"),
    group_by(["state"], every, "keep"),
    group_by(["age"], {"sum": ("sum", "votes"), "size": ("size", None), "first": ("first", "state")}, "keep"),
    group_by(["state", "age"], {"sum": ("sum", "votes"), "mean": ("mean", "votes"), "size": ("size", None)}, "keep"),
    group_by(["state", "age"], {"count": ("count", "votes"), "max": ("max", "age")}, "drop"),
]

sorted_frame = df.sort_values(["state", "votes"], ascending=[True, False], na_position="last", kind="stable")
sorts = [
    {
        "by": [{"column": "state"}, {"column": "votes", "descending": True}],
        "expected": [[name, clean(sorted_frame[name].tolist())] for name in people],
    }
]

pivoted = df.pivot_table(index="state", columns="age", values="votes", aggfunc="sum", observed=True).reset_index()
pivots = [
    {
        "index": ["state"],
        "columns": "age",
        "values": "votes",
        "aggregate": "sum",
        "expected": [[str(name), clean(pivoted[name].tolist())] for name in pivoted.columns],
    }
]

cells = pd.MultiIndex.from_product([["F", "M", "X"], [1, 2, 3]], names=["sex", "age"]).to_frame(index=False)
crossings = [
    {
        "columns": {
            "sex": {"type": "categorical", "values": ["M", "F", "M"], "categories": ["F", "M", "X"]},
            "age": {"type": "i32", "values": [3, None, 1, 2, 1]},
        },
        "expected": [[name, clean(cells[name].tolist())] for name in cells.columns],
    }
]

left = {
    "k1": {"type": "categorical", "values": ["a", "b", None, "c", "b", "a"]},
    "k2": {"type": "i32", "values": [1, 2, 3, None, 2, 1]},
    "lv": {"type": "f64", "values": [1.0, 2.0, 3.0, 4.0, 5.0, 6.0]},
}
right = {
    "k1": {"type": "categorical", "values": ["b", "a", None, "d", "b", "c"]},
    "k2": {"type": "i32", "values": [2, 1, 3, 4, 2, None]},
    "lv": {"type": "f64", "values": [10.0, 20.0, 30.0, 40.0, 50.0, 60.0]},
    "rv": {"type": "f64", "values": [None, 2.5, 3.5, 4.5, 5.5, 6.5]},
}


def polars_frame(spec):
    dtypes = {"categorical": pl.String, "i32": pl.Int32, "f64": pl.Float64}
    return pl.DataFrame({name: pl.Series(name, column["values"], dtype=dtypes[column["type"]]) for name, column in spec.items()})


joins = []
for how in ["inner", "left", "full"]:
    out = polars_frame(left).join(
        polars_frame(right),
        on=["k1", "k2"],
        how=how,
        maintain_order="left_right",
        coalesce=True,
        nulls_equal=False,
    )
    joins.append({"on": ["k1", "k2"], "how": how, "expected": [[name, clean(out[name].to_list())] for name in out.columns]})

json.dump(
    {
        "versions": {"pandas": pd.__version__, "polars": pl.__version__},
        "people": people,
        "groupBy": group_bys,
        "sort": sorts,
        "pivot": pivots,
        "crossing": crossings,
        "join": {"left": left, "right": right, "cases": joins},
    },
    open("fixtures.json", "w"),
    indent=1,
)
