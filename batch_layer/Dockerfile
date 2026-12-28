FROM apache/spark:4.3.0-python3
USER root
RUN pip3 install --no-cache-dir pymongo==4.13.2 numpy==1.26.4 && mkdir -p /models && chown 185:185 /models
WORKDIR /app
ENV PYTHONPATH=/app PYTHONUNBUFFERED=1 OPENBLAS_NUM_THREADS=1
COPY *.py ./
USER 185
ENTRYPOINT ["/opt/spark/bin/spark-submit","--master","local[2]","--driver-memory","2g","--conf","spark.sql.shuffle.partitions=8","--conf","spark.ui.enabled=false","/app/job.py"]
