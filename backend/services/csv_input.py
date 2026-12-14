"""Row-level feedback for both vocabulary import paths."""
import csv
from fastapi import HTTPException


def csv_rows(reader):
    try:
        yield from reader
    except csv.Error as exc:
        raise HTTPException(400, f"CSV 第 {reader.line_num} 行格式错误，请检查引号和分隔符。") from exc
