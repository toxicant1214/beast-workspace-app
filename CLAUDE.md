# BEAST Workspace 開發規則

## 安全性（每個新功能都要照做）

畫面上的權限只是方便，真正的保護要放在資料庫。新增資料表或功能時：

1. **一定開 RLS**。新表建立後馬上 `alter table ... enable row level security;`。
2. **不准用 `true` 當寫入條件**。新增／修改／刪除的 policy 不能是 `using (true)` 或 `with check (true)`。
3. **寫入照頁面權限判斷**：
   - 屬於某個頁面的資料 → `public.can_edit_module('<module_key>')`
     （主管永遠通過；老師要在「權限設定」被開該頁的「編輯」）。
   - 所有在職老師都會填的資料（例如請假、點心選擇）→ `public.is_active_staff()`，
     能限縮到「自己的資料」就再加條件，例如 `teacher_id = public.current_teacher_id()`。
   - 只有主管能動 → `public.is_workspace_admin()`。
4. **讀取**：預設 `public.is_active_staff()`；檢視帳號（總校主管等）要另外加專用的 viewer policy。
5. **敏感資料**（匯款帳號、薪資、考核扣分規則）→ 只有主管能讀寫，不透過 LINE 傳送。
6. **新頁面要在 `TeacherPermissionModal.jsx` 的 `PERMISSION_MODULES` 加一個 key**，畫面判斷和資料庫判斷用同一個 key。
7. **後端 API**：用 `require_login()`／`require_login(admin=True)`；後端用 service role 會跳過 RLS，所以後端自己要檢查身分與權限。
8. **公開連結**（不需登入的頁面）：隨機 token（≥ 24 bytes）、要有效期限或可停用、頁面加 noindex／no-store、輸出要 escape、不顯示帳號等敏感資料。
9. 做完跑一次 Supabase security advisors，確認沒有新的警告。

現有的 helper functions：`is_workspace_admin()`、`is_active_staff()`、`can_edit_module(key)`、`can_view_module(key)`、`current_teacher_id()`、`is_my_student(student_id)`、`owns_leave_request(request_id)`、`is_class_teacher(class_id)`、`is_dinner_manager()`、`is_dinner_billing_viewer()`。
