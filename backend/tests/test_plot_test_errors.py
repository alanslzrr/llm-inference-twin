import plot_test_errors as figure
import pytest


def test_the_committed_figure_matches_the_published_table():
    assert figure.OUTPUT.read_text() == figure.figure()


def test_the_table_is_read_with_its_decimal_commas_and_coverage():
    rows = figure.read_rows(figure.SOURCE.read_text())
    assert rows["Oráculo", "concurrent"] == (10.2, "15/16")
    assert rows["Causal", "serial"] == (88.7, "6/8")


def test_a_missing_row_is_rejected_instead_of_drawn():
    text = figure.SOURCE.read_text()
    without_causal = "\n".join(line for line in text.splitlines() if "| Causal |" not in line)
    with pytest.raises(ValueError, match="Causal"):
        figure.read_rows(without_causal)
