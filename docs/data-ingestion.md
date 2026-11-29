# Dual-mode Data Ingestion

ผู้ใช้เลือกปี 2021–2026 เพื่อให้ Express ดาวน์โหลด Excel ตาม URL ทางการของ Air4Thai หรือเลือก Manual Upload เพื่อส่งไฟล์ผ่าน presigned PUT ทั้งสองโหมดเก็บ raw bytes และใช้ EventBridge กับ State Machine เดิม

```text
Automated Import → Express → Air4Thai → Express → S3 Incoming
Manual Upload   → Express signs URL → Browser PUT → S3 Incoming

S3 Incoming → EventBridge → Check_batch
  → AlreadyProcessed? → StopAtAlreadyProcessed
                      → WaitForYear → Check_batch
                      → Validate_batch → Fetch_weather → Validate_weather
                        → Transform_batch → Verify_batch → PublishIceberg
                        → FinalizeIceberg → Analysis_batch
```

## API และการลองใหม่

| Endpoint | สัญญา |
|---|---|
| `GET /api/import/sources` | ปี, URL และหลักฐาน coverage จาก [source config](../backend/src/config/datasetSources.js) |
| `POST /api/import` | รับ `{ "year": 2026 }` และ optional header `Idempotency-Key` แบบ UUID v4 |
| `POST /api/upload-url` | รับ metadata ของไฟล์และ optional `Idempotency-Key` หน้าเว็บส่ง SHA-256 ให้ S3 ตรวจ bytes ตอน PUT |

คีย์ใช้ `incoming/pm25/year=YYYY/<attempt UUID>__<original filename>.xlsx` อยู่ในโฟลเดอร์ปีเดิมที่ EventBridge, `check_batch` และ `validate_batch` รองรับ เก็บชื่อเดิม, source, SHA-256 และ ID ไว้ใน object metadata โดย Manual Upload ที่ใช้สัญญาเดิมและไม่ส่ง SHA-256 ยังออก URL ได้ ชื่อไฟล์เดิมก็อยู่ท้ายคีย์เสมอ

เมื่อผู้ใช้เริ่มใหม่ Browser สร้าง UUID ใหม่และใช้คีย์ใหม่แม้ bytes เหมือนเดิม การลองใหม่ของ attempt เดิมส่ง UUID เดิม ใช้ `If-None-Match: *` และ Automated Import ตรวจ SHA-256 ของคีย์นั้นเท่านั้นเมื่อ S3 ไม่ยืนยัน PUT การใช้ attempt เดิมกับ bytes ที่เปลี่ยนแล้วอาจตอบ `409 ATTEMPT_CONFLICT` ให้เริ่ม attempt ใหม่ Manual PUT อาจคืน `412` เมื่อ S3 ได้รับ bytes รอบก่อนแล้ว

API Import คืน `ingestionStatus: "stored"` และ `pipelineStatus: "awaiting_execution"` เมื่อยืนยัน object ได้ หน้าเว็บ Manual Upload แสดงผลเดียวกันเมื่อ S3 PUT ตอบ 2xx `batchId` คือปีตามสัญญา Pipeline ส่วน `ingestionId`, `run_id` และ execution ARN เป็นคนละตัว ข้อมูล Analytics ที่แสดงปีเดิมใช้ประกอบการตัดสินใจของผู้ใช้ หน้า Data Management จะค้นหา execution ของ attempt นั้นหลังการจัดเก็บ ดู [คู่มือ Pipeline Monitoring](pipeline-monitoring.md)

## การตัดสินใจของ Pipeline

1. `Check_batch` อ่าน raw object และคำนวณ SHA-256 เอง แล้วเทียบกับ `_SUCCESS.json` ที่อ้างถึงตาราง Iceberg ปัจจุบันและ receipt ของปีนั้น หาก marker Iceberg เก่ายังไม่มี digest จะอ่าน raw object ที่ marker อ้างถึงด้วย ETag precondition ส่วน marker จาก pipeline ที่เผยแพร่ Parquet อย่างเดียวส่งต่อให้ตรวจและเผยแพร่ตามปกติ
2. ถ้า SHA-256 ตรงกันให้ใช้ branch `StopAtAlreadyProcessed` พร้อม business outcome `DUPLICATE_SKIPPED` จึงไม่รันขั้นตอน Weather, Transform, Glue หรือ Analytics
3. Pipeline เก็บผลของ raw event แยกที่ `pipeline-results/year=YYYY/<identity>.json` โดย identity มาจาก source key และ ETag การส่ง event เดิมที่เคย publish หรือ skip แล้วคืน `EVENT_ALREADY_HANDLED` ส่วนการอัปโหลดตั้งใจรอบใหม่มีคีย์ใหม่และเทียบ snapshot ปัจจุบันตามปกติ ประวัติ event ที่เสร็จก่อน rollout อาจไม่มี result record
4. ไฟล์ใหม่หรือไฟล์ที่เปลี่ยนเข้าตรวจ schema, ปี, สถานีและสภาพอากาศตามเดิม `Validate_batch` รองรับชีต `DATA` และชื่อเก่า `PM2.5` และตรวจว่า raw object ยังตรงกับ ETag และ SHA-256 ที่ Check_batch อ่านไปแล้ว
5. Glue ใช้ left anti join ของ `station_id + date` กับ partition ปัจจุบัน หยุดด้วย `COVERAGE_REGRESSION` หากคีย์ที่เผยแพร่ไว้หายไป และยังใช้ atomic overwrite ของปีเดิม ชุดข้อมูลบางส่วนของปีใช้ได้เมื่อยังไม่มีชุดเดิมหรือเก็บคีย์เดิมได้ครบ
6. `FinalizeIceberg` ตรวจ receipt และข้อมูลที่เขียนก่อนบันทึก SHA-256 ของ snapshot ใหม่ลง `_SUCCESS.json` และเก็บ event outcome `PUBLISHED` แยกจากผล duplicate

### การเขียนพร้อมกันและการกู้คืน

`Check_batch` ใช้ conditional S3 write สำหรับ `pipeline-locks/year=YYYY.json` และใช้ execution ARN จาก Step Functions เป็นเจ้าของ งานอื่นของปีเดียวกันรอใน `WaitForYear` แล้วตรวจใหม่ จากนั้น Glue เปลี่ยนสถานะเป็น `publishing` ด้วย ETag precondition ก่อนลงมือเขียน ทั้ง lock และ result อยู่ภายนอก Incoming prefix

ถ้างานเดิมล้มเหลวก่อนเข้า publication งานใหม่เข้าตรวจได้เมื่อ execution เดิมสิ้นสุด ถ้าล้มเหลวหลัง lock เปลี่ยนเป็น `publishing` ระบบคง lock ไว้จนผู้ดูแลตรวจ Glue run, Iceberg snapshot, receipt และ success marker ให้ตรงกันก่อนปรับ lock/replay ใช้การส่งครั้งใหม่หลังยืนยันผลการทำงานเดิม หลีกเลี่ยง redrive ตรงจุด commit ที่ผลอาจยังไม่แน่ชัด

## เงื่อนไขก่อนเปิดรับไฟล์

เว็บตั้ง `PIPELINE_INGESTION_READY=false` โดยค่าเริ่มต้นเพื่อป้องกันการส่งเข้า Pipeline รุ่นเดิมที่ยังแทนที่ทั้งปีโดยไม่ตรวจ coverage เมื่อได้รับอนุญาตให้ rollout ให้หยุดตัวส่งข้อมูลชั่วคราว รอ executions เดิมเสร็จ แล้ว deploy `check_batch`, `validate_batch`, `finalize_iceberg`, Glue script และ State Machine definition ที่แก้ร่วมกันใน repository เดิม จากนั้นยืนยันผลในสภาพแวดล้อมทดสอบก่อนตั้ง `PIPELINE_INGESTION_READY=true` และรีสตาร์ตเว็บ

- ให้ role ของ Pipeline อ่าน raw object, success marker และอ่าน/เขียนเฉพาะ `pipeline-locks/` กับ `pipeline-results/` รวมทั้งให้ `check_batch` ใช้ `states:DescribeExecution` สำหรับ execution ARN ของ State Machine เดิม ตรวจ AWS SDK ของ Lambda ว่ารองรับ conditional `PutObject` Glue 5.0 ใช้ before-sign hook เพื่อส่ง `If-Match` กับ SDK ที่ runtime มีให้
- ให้ role ของ Express คงสิทธิ์ Analytics เดิม ใช้ `s3:PutObject` และ `s3:GetObject` เฉพาะ Incoming ที่ต้องใช้ `GetObject` ใช้รองรับ HEAD ของ attempt หลังผล PUT ไม่แน่ชัด ส่วน Manual Upload คง [CORS template](ingestion-cors.json) และ checksum/metadata headers เดิม
- [รายงาน Air4Thai](air4thai-coverage.md) ระบุ SHA-256 และ coverage ล่าสุดที่ตรวจได้ ปี 2026 ในชุดที่ตรวจมีข้อมูลถึง 30 มิ.ย. ใช้ช่วงเวลาเดียวกันเมื่อต้องเทียบกับปีเต็ม

## ตรวจซ้ำ

```bash
node --test backend/test/analytics.test.js backend/test/upload.test.js backend/test/ingestion.test.js
python -B -m unittest discover -s pm25_weather/test -p test_ingestion_pipeline.py
npm run build
```

ชุดทดสอบ Node ใช้ mock S3 สำหรับการเขียนไฟล์เดิมซ้ำอย่างตั้งใจ, ไฟล์ปีเดิมที่เปลี่ยน, Manual presign และรีเควสต์ที่ S3 รับแล้วแต่ตอบกลับไม่ถึง ชุด Python ใช้ mock AWS และทดสอบ decision ของ `check_batch`, event retry, ชีตเก่าและ coverage guard สำหรับ end-to-end จริงให้ใช้ bucket และ Iceberg table ทดสอบหลังได้รับอนุญาต ตรวจว่า duplicate ไปจบที่ branch เดิม, ไฟล์ที่มีข้อมูลเพิ่มเผยแพร่ได้ และไฟล์ที่ตัดคีย์วัน–สถานีไม่เปลี่ยน snapshot ปัจจุบัน
