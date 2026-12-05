"""Writes frames.json: pandas window, rank, shift and reshape results, and
Arrow IPC streams written by pyarrow and Polars. Run with `python3 frames.py`,
then `vp fmt --write frames.json`."""

import base64
import io
import json
import math

import pandas as pd
import polars as pl
import pyarrow as pa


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


x = [3.0, None, 1.0, 4.0, 1.0, 5.0, None, None, 9.0, 2.0, 6.0, 5.0, 3.0, 5.0]
g = ["a", "b", "a", "a", "b", "b", "a", "b", "a", "a", "b", "b", "a", "b"]
s = pd.Series(x, dtype="float64")
grouped = pd.DataFrame({"g": g, "x": s}).groupby("g")["x"]

rolling = []
for window, min_periods, center in [(3, None, False), (3, 1, False), (4, 2, True), (5, 3, True), (1, None, False), (20, 1, False)]:
    r = s.rolling(window, min_periods=min_periods, center=center)
    for op in ["sum", "mean", "min", "max", "var", "std", "count"]:
        rolling.append({"window": window, "minPeriods": min_periods, "isCentered": center, "op": op, "expected": clean(getattr(r, op)())})

expanding = []
for min_periods in [1, 3]:
    e = s.expanding(min_periods=min_periods)
    for op in ["sum", "mean", "min", "max", "var", "std", "count"]:
        expanding.append({"minPeriods": min_periods, "op": op, "expected": clean(getattr(e, op)())})

ewm = []
for params in [{"alpha": 0.3}, {"span": 4}, {"com": 1.5}, {"halflife": 2}]:
    for adjust in [True, False]:
        for ignore_na in [False, True]:
            for min_periods in [0, 3]:
                expected = s.ewm(**params, adjust=adjust, ignore_na=ignore_na, min_periods=min_periods).mean()
                ewm.append({"params": params, "isAdjusted": adjust, "shouldIgnoreNulls": ignore_na, "minPeriods": min_periods, "expected": clean(expected)})

grouped_rolling = clean(grouped.rolling(2, min_periods=1).mean().reset_index(level=0, drop=True).sort_index())
grouped_ewm = clean(grouped.transform(lambda v: v.ewm(alpha=0.5).mean()))
grouped_expanding = clean(grouped.transform(lambda v: v.expanding().sum()))

ranks = []
for method in ["average", "min", "max", "first", "dense"]:
    for ascending in [True, False]:
        ranks.append({"method": method, "isAscending": ascending, "expected": clean(s.rank(method=method, ascending=ascending)), "grouped": clean(grouped.rank(method=method, ascending=ascending))})

shifts = [{"periods": p, "expected": clean(s.shift(p)), "grouped": clean(grouped.shift(p))} for p in [1, 2, -1, -3, 0, 20]]

wide = pd.DataFrame({
    "division": pd.Series(["Kooyong", "Higgins", "Goldstein"], dtype="category"),
    "year": pd.Series([2019, 2022, 2022], dtype="Int32"),
    "alp": pd.Series([10.5, None, 3.0], dtype="float64"),
    "lib": pd.Series([40.0, 30.0, None], dtype="float64"),
    "grn": pd.Series([20.0, 25.0, 15.0], dtype="float64"),
})
melted = wide.melt(id_vars=["division", "year"], value_vars=["alp", "lib", "grn"], var_name="party", value_name="share")
stacked = wide.set_index(["division", "year"])[["alp", "lib", "grn"]].stack(future_stack=True).rename("share").reset_index().rename(columns={"level_2": "party"})
long = melted.dropna(subset=["share"])
unstacked = long.set_index(["division", "party"])["share"].unstack("party").reset_index()


def columns_of(frame):
    return [[name, clean(frame[name].astype(object).tolist())] for name in frame.columns]


def ipc(table, writer=None):
    sink = io.BytesIO()
    if writer is None:
        with pa.ipc.new_stream(sink, table.schema) as w:
            w.write_table(table)
    else:
        writer(sink)
    return base64.b64encode(sink.getvalue()).decode()


arrow_table = pa.table({
    "f64": pa.array([1.5, None, -3.25], pa.float64()),
    "f32": pa.array([1.5, 2.0, None], pa.float32()),
    "i32": pa.array([-1, None, 2147483647], pa.int32()),
    "u8": pa.array([0, 255, None], pa.uint8()),
    "i16": pa.array([-32768, 0, 7], pa.int16()),
    "bool": pa.array([True, None, False], pa.bool_()),
    "party": pa.array(["ALP", None, "LIB"], pa.string()).dictionary_encode(),
    "name": pa.array(["b", "a", None], pa.string()),
    "big": pa.array([1, -(2**53), None], pa.int64()),
})
file_sink = io.BytesIO()
with pa.ipc.new_file(file_sink, arrow_table.schema) as w:
    w.write_table(arrow_table.slice(0, 2))
    w.write_table(arrow_table.slice(2))
polars_frame = pl.DataFrame({
    "division": pl.Series(["Kooyong", "Higgins", None], dtype=pl.Categorical),
    "votes": pl.Series([1200, None, 950], dtype=pl.Int64),
    "share": pl.Series([0.5, 0.25, None], dtype=pl.Float64),
})
polars_sink = io.BytesIO()
polars_frame.write_ipc_stream(polars_sink, compat_level=pl.CompatLevel.oldest())

def stream_with(table, **options):
    sink = io.BytesIO()
    with pa.ipc.new_stream(sink, table.schema, options=pa.ipc.IpcWriteOptions(**options)) as w:
        w.write_table(table)
    return base64.b64encode(sink.getvalue()).decode()


rejected = {
    "inexact": ipc(pa.table({"big": pa.array([2**53 + 1], pa.int64())})),
    "timestamp": ipc(pa.table({"at": pa.array([0], pa.timestamp("ms"))})),
    "nested": ipc(pa.table({"xs": pa.array([[1]], pa.list_(pa.int32()))})),
    "compressed": stream_with(pa.table({"x": pa.array([1.0] * 100)}), compression="lz4"),
}

out = {
    "versions": {"pandas": pd.__version__, "polars": pl.__version__, "pyarrow": pa.__version__},
    "x": clean(s.tolist()),
    "g": g,
    "rolling": rolling,
    "expanding": expanding,
    "ewm": ewm,
    "groupedRolling": grouped_rolling,
    "groupedEwm": grouped_ewm,
    "groupedExpanding": grouped_expanding,
    "ranks": ranks,
    "shifts": shifts,
    "wide": columns_of(wide),
    "melt": columns_of(melted),
    "stack": columns_of(stacked),
    "unstack": columns_of(unstacked),
    "arrow": {
        "stream": ipc(arrow_table),
        "file": base64.b64encode(file_sink.getvalue()).decode(),
        "columns": [[name, clean(arrow_table.column(name).to_pylist())] for name in arrow_table.column_names],
        "polars": base64.b64encode(polars_sink.getvalue()).decode(),
        "polarsColumns": [[name, clean(polars_frame[name].to_list())] for name in polars_frame.columns],
        "rejected": rejected,
    },
}

with open(__file__.replace("frames.py", "frames.json"), "w") as f:
    json.dump(out, f, indent=1)
    f.write("\n")
