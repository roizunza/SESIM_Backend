FROM python:3.12-slim

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY main.py seed_dev.py ingesta.py crear_primer_titular.py crear_cuentas_temporales.py .

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
