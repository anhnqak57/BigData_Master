from speed_layer.sinks import fan_out, mongo_upsert_sink


def test_mongo_sink_upserts_by_key_so_replays_do_not_duplicate(mongo_db):
    sink = mongo_upsert_sink(mongo_db.out, "alert_id", [("symbol", 1), ("event_time_ms", -1)])
    first = [{"alert_id": "A|BTCUSDT|1", "symbol": "BTCUSDT", "event_time_ms": 1, "severity": "medium"}]
    sink(None, first)
    sink(None, [{**first[0], "severity": "high"}])
    sink(None, [])

    assert list(mongo_db.out.find()) == [{**first[0], "_id": "A|BTCUSDT|1", "severity": "high"}]
    assert "_id" not in first[0]
    assert "symbol_1_event_time_ms_-1" in mongo_db.out.index_information()


def test_fan_out_calls_every_sink_in_order():
    calls = []
    fan_out(lambda _s, r: calls.append(("a", r)), lambda _s, r: calls.append(("b", r)))(None, [1])
    assert calls == [("a", [1]), ("b", [1])]
