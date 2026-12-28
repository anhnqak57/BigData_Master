import os
import shutil
import socket
import subprocess
import sys
import time

import pytest


@pytest.fixture(scope="session")
def spark():
    from pyspark.sql import SparkSession

    # Worker Python phải cùng phiên bản với driver, nếu không Spark báo PYTHON_VERSION_MISMATCH.
    os.environ.setdefault("PYSPARK_PYTHON", sys.executable)
    session = (
        SparkSession.builder.master("local[2]")
        .appName("speed-layer-tests")
        .config("spark.sql.session.timeZone", "UTC")
        .config("spark.sql.shuffle.partitions", "2")
        .config("spark.ui.enabled", "false")
        .getOrCreate()
    )
    session.sparkContext.setLogLevel("ERROR")
    yield session
    session.stop()


def _free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


@pytest.fixture(scope="session")
def mongo_server(tmp_path_factory):
    binary = shutil.which("mongod")
    if binary is None:
        pytest.skip("cần mongod để chạy test này")
    port = _free_port()
    workdir = tmp_path_factory.mktemp("mongo")
    process = subprocess.Popen(
        [binary, "--port", str(port), "--bind_ip", "127.0.0.1", "--dbpath", str(workdir), "--quiet"],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    from pymongo import MongoClient
    from pymongo.errors import PyMongoError

    client = MongoClient(host="127.0.0.1", port=port, serverSelectionTimeoutMS=500)
    for _ in range(100):
        try:
            client.admin.command("ping")
            break
        except PyMongoError:
            time.sleep(0.1)
    else:
        process.kill()
        pytest.fail("mongod không khởi động được")
    yield client
    client.close()
    process.terminate()
    process.wait(timeout=10)


@pytest.fixture
def mongo_db(mongo_server):
    mongo_server.drop_database("speed_test")
    return mongo_server["speed_test"]
