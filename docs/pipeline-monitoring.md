# Pipeline Execution Monitoring

หน้า **Data Management** ติดตาม execution ใน AWS Step Functions หลัง Automated Import หรือ Manual Upload ยืนยันการจัดเก็บใน S3 ทั้งสองช่องทางใช้หน้าติดตามเดียวกัน Monitoring เป็น near-real-time ผ่าน HTTP polling และอ่านเฉพาะข้อมูลจาก AWS ที่มีอยู่

## การตั้งค่า

1. ใน AWS Console เปิด EventBridge rule ที่รับ Object Created ของ bucket และ prefix `incoming/pm25/` แล้วคัดลอก State Machine ARN จากแท็บ Targets เลือก rule ที่ Enabled
2. ตั้ง `AWS_REGION`, `S3_BUCKET_NAME` และ `STATE_MACHINE_ARN` ใน root `.env` โดยใช้ unqualified ARN ของ Standard workflow ใช้ `S3_ANALYSIS_PREFIX` เดิมสำหรับตรวจชื่อ analytics manifest
3. ให้สิทธิ์ด้านล่างกับ identity ของ Express แล้วรีสตาร์ตด้วย `npm run dev` สำหรับ development หรือ `npm run build` ตามด้วย `npm start` สำหรับ production
4. เข้า Data Management แล้วเปิด execution ที่มีอยู่ผ่าน Execution History เปรียบเทียบ AWS status, input, ชื่อและลำดับ state, timestamps และ terminal branch กับ Execution details และ Events ใน Step Functions Console ใช้ execution ที่มีอยู่ตรวจได้โดยไม่ต้องอัปโหลดไฟล์

| IAM actions | Resource ที่จำกัดขอบเขต |
| --- | --- |
| `states:DescribeStateMachine`, `states:ListExecutions` | ARN ของ state machine ที่ระบุใน `.env` |
| `states:DescribeExecution`, `states:GetExecutionHistory` | `arn:<partition>:states:<region>:<account>:execution:<state-machine-name>:*` |
| `s3:GetObject` | Objects ภายใต้ `incoming/pm25/` สำหรับ HEAD และ `pipeline-results/` สำหรับอ่าน receipt เมื่อมี |

หาก S3 ปิด `s3:ListBucket` การเรียก HEAD กับ object ที่ไม่มีอยู่สามารถตอบ `403` ได้ จึงแสดงข้อผิดพลาดด้านสิทธิ์หรือการเข้าถึง ส่วน receipt เป็นหลักฐานเสริมและ API ยังลองค้นจาก execution input เมื่อ receipt หาไม่พบหรือถูกปฏิเสธสิทธิ์ เลือกจำกัดสิทธิ์ KMS ตาม key หาก receipt ต้องใช้ SSE-KMS ใช้ Monitoring ในเครื่องหรือ trusted environment ตามข้อจำกัดการเข้าถึงใน README เนื่องจากแอปยังไม่มีระบบยืนยันตัวตนและประวัติแสดงชื่อไฟล์ของโปรเจกต์ [SFN service authorization](https://docs.aws.amazon.com/service-authorization/latest/reference/list_stepfunctions.html) · [S3 HeadObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_HeadObject.html)

## API และการจับคู่

| GET | วิธีใช้ |
| --- | --- |
| `/api/pipeline/status/:ingestionId?objectKey=...` | ส่ง UUID และ URL-encoded S3 object key จากผลการนำเข้า ใช้ `awaiting_execution` ระหว่างที่หลักฐานการจับคู่ยังมาไม่ถึง |
| `/api/pipeline/executions` | รับ `limit` สูงสุด 20, `nextToken`, `status`, `year`, `ingestionMethod` และ `refresh=1` เพื่ออ่านรายการ AWS ใหม่ ผลเรียงใหม่ไปเก่า |
| `/api/pipeline/executions/:executionId` | เปิด timeline ด้วยชื่อ execution ภายใต้ workflow ที่กำหนด |

Express ตรวจ UUID กับ prefix ของชื่อไฟล์และยืนยัน object ด้วย `HeadObject` จากนั้นลองอ่าน receipt เดิมที่ `pipeline-results/year=YYYY/<event hash>.json` ด้วย `GetObject` และยืนยัน ARN จาก `DescribeExecution` หากยังจับคู่ไม่ได้ จะใช้ `ListExecutions` สูงสุด 3 หน้า หน้า 15 รายการ แล้วตรวจ input ของ execution ว่า bucket และ key ตรงกันทั้งค่า รวมถึง ETag และ version ID เมื่อ input มีฟิลด์ดังกล่าว ถ้าพบหลาย execution ที่ตรงกันและไม่มี receipt ยืนยัน ระบบแสดงว่าการจับคู่ยังไม่สำเร็จ

AWS status และผลทางธุรกิจแสดงแยกกัน `SUCCEEDED` อาจเป็น `PUBLISHED`, `DUPLICATE_SKIPPED`, `EVENT_ALREADY_HANDLED`, `QUARANTINED` หรือผลที่ยังยืนยันไม่ได้ Pipeline failure อาจมีหลักฐานเป็น `VALIDATION_FAILED`, `PUBLICATION_FAILED` หรือ `ANALYTICS_FAILED` การตอบข้อผิดพลาดจาก Monitoring เก็บสถานะล่าสุดที่เคยยืนยันได้ใน UI `TIMED_OUT` และ `ABORTED` ใช้สถานะจาก AWS

## Timeline และความคืบหน้า

| State | ชื่อใน UI |
| --- | --- |
| `Check_batch` | Check Batch |
| `Validate_batch` | Validate Dataset |
| `Fetch_weather` | Fetch Weather |
| `Validate_weather` | Validate Weather |
| `Transform_batch` | Transform Dataset |
| `Verify_batch` | Verify Dataset |
| `PublishIceberg` | Publish to Iceberg |
| `FinalizeIceberg` | Finalize Publication |
| `Analysis_batch` | Generate Analytics |
| `WaitForYear`, `Quarantine_batch` | Conditional stages เมื่อมีหลักฐานใน execution |

`GetExecutionHistory` ระบุ state visits, retries และผลจาก event lineage ความคืบหน้าคือจำนวน main stages ที่สำเร็จจากทั้งหมด 9 ขั้น ขั้นที่ข้ามและขั้นที่ทำซ้ำไม่เพิ่มตัวนับ เวลา execution ใช้ AWS start และ stop timestamps ขั้นที่กำลังรันแสดง elapsed time แต่ละขั้นใช้ระยะเวลาจาก event timestamps ถ้าข้อมูลเวลาไม่ครบจะแสดงว่าไม่มีข้อมูล

Quarantined ต้องมีหลักฐานว่า `Quarantine_batch` สำเร็จและ execution ไปถึง `Quarantined` UI แสดง validation codes และ timestamp ที่ยืนยันได้ ส่วน reason กับ quarantine S3 key จะแสดงเมื่อมี metadata รองรับ Weather validation failure ใน workflow ที่ตรวจไปที่ `WeatherFetchFailed` โดยตรง

## Polling, cache และข้อจำกัด

- UI อ่านสถานะทีละคำขอ เริ่มทันทีหลังยืนยัน ingestion แล้วรอ 3 วินาทีจากคำตอบก่อนอัปเดตอีกครั้ง หยุดเมื่อผู้ใช้พักการติดตาม ออกจากหน้า หรือได้รับผล terminal ที่ยืนยันได้ มี backoff เมื่ออ่านไม่ได้และพักคำขอขณะซ่อนแท็บ เมื่อค้นหาราว 120 วินาทีแล้วยังไม่พบ กด Refresh status เพื่อค้นใหม่ได้
- เมื่อ Monitoring พบการจบของ execution ที่กำลังติดตาม หรือยืนยันผลของข้อมูลเพิ่มเติม Execution History จะขอ AWS list ใหม่และคงหน้ากับตัวกรองเดิมไว้ การอัปเดตเริ่มเมื่อ polling เห็นผลแล้ว โดย AWS อาจใช้เวลาอัปเดตผลการค้นหา
- Browser เก็บ reference ล่าสุดได้ 15 attempts และค้นสถานะจาก Backend ใหม่เมื่อเปิดหน้า ประวัติส่วนรวมมาจาก AWS โดยโหลด timeline เมื่อเปิดรายละเอียดและอ่านหลักฐานสาขาเพิ่มเติมสำหรับผลสำเร็จที่ยังจำแนกไม่ได้ ตัวกรองปี วิธีนำเข้า และ Quarantine ใช้กับแต่ละหน้า AWS จึงอาจมีหน้าว่างก่อนพบผลในหน้าถัดไป
- Backend รวมคำขอซ้ำและ cache การจับคู่ชั่วคราว หลัง resolve จะอ่าน execution ตาม ARN และดึงเฉพาะ history ที่เพิ่มขึ้นเมื่อทำได้ ประวัติขนาดใหญ่หรือ event ที่ AWS ส่งมาไม่ครบอาจแสดง partial `nextToken` หมดอายุได้ Standard workflows เก็บประวัติจำนวนจำกัดและเก็บ execution ที่เสร็จแล้ว 90 วัน รายการเก่าที่ไม่มี UUID หรือ S3 metadata ยังเปิดจาก History ได้ แต่บางฟิลด์จะแสดง Unknown [AWS execution history](https://docs.aws.amazon.com/step-functions/latest/apireference/API_GetExecutionHistory.html) · [AWS service quotas](https://docs.aws.amazon.com/step-functions/latest/dg/service-quotas.html)
- Dashboard ขอ refresh ผ่าน API Analytics เดิมเมื่อพบ publication และ `Analysis_batch` สำเร็จพร้อม manifest key ที่ตรงกัน โดยจดจำ signal ที่ประมวลผลแล้วใน browser หากเปิด Dashboard ภายหลัง signal จะถูกใช้เมื่อเปิดหน้า API cache อยู่ในแต่ละ Express process และใช้ TTL เดิม
- งาน reliability ของ Processing Pipeline แยกจาก Phase นี้ ได้แก่ Year Lock, การรอ `WaitForYear`, ความต่อเนื่องระหว่าง Iceberg commit กับ finalize และความสอดคล้องของ publication เมื่อมีข้อผิดพลาดระหว่างทาง

## การตรวจสอบ

```bash
node --test backend/test/analytics.test.js backend/test/upload.test.js backend/test/ingestion.test.js backend/test/pipeline.test.js frontend/test/pipelineApi.test.js
python -B -m unittest discover -s pm25_weather/test -p test_ingestion_pipeline.py
npm run build
```

ผลทดสอบ Node 30 รายการและ Python 9 รายการผ่าน รวมถึง build และ smoke test ของ `npm run dev` กับ `npm start` Chrome headless ที่ viewport 390px ใช้ HTTP fixtures ในเครื่องเพื่อทดสอบสองช่องทาง ingestion, การกลับมาติดตามหลัง reload, การเลือก attempt, ขั้นรอและล้มเหลว, Duplicate, Quarantine, การหยุด polling, การแสดงข้อผิดพลาดของ Monitoring และการ refresh Dashboard หนึ่งครั้งเมื่อ Analytics พร้อม

ตรวจ AWS แบบอ่านอย่างเดียวจาก EventBridge rule `pm25-weather-incoming` ที่ Enabled พบ Standard workflow และอ่าน execution ล่าสุด 4 รายการด้วยโค้ด Monitoring สำเร็จ พบ Published พร้อม Analytics 2 รายการ, Quarantined 1 รายการ และ Duplicate Skipped 1 รายการ จับคู่ Automated Import ที่มี UUID ได้ตรงกับ execution ARN จาก input รายการ Quarantined มี validation errors และ timestamp ส่วน quarantine reason และ S3 key ไม่อยู่ใน metadata ที่อ่านได้ workflow ที่ deploy อยู่ยังไม่มี `WaitForYear` จึงใช้ fixture ทดสอบเส้นทางนี้

การใช้ Express และ HTTP เดิมทำให้โครงสร้างของงานเหมาะกับขนาดโปรเจกต์ตาม Appropriate Complexity ฝั่ง Monitoring อาศัยเหตุการณ์จริงเพื่อให้ UI สื่อสารผลได้ตรงกัน ส่วนช่วง polling และ cache จำกัดค่าใช้จ่ายและยอมให้การแสดงผลล่าช้าได้เล็กน้อย เอกสาร สัญญา API และชุดทดสอบช่วยให้ตรวจผลซ้ำได้
