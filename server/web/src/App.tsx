import { useTranslation } from "react-i18next";
import { Navigate, Route, Routes } from "react-router";
import { AppLayout } from "./app/AppLayout";
import { NavigationBridge } from "./app/NavigationBridge";
import { NotFound } from "./components/NotFound";
import { AccountPage } from "./features/account/AccountPage";
import { PagePlaceholder } from "./components/PagePlaceholder";
import { ChangePasswordPage } from "./features/auth/ChangePasswordPage";
import { LoginPage } from "./features/auth/LoginPage";
import { RequireAuth } from "./features/auth/RequireAuth";
import { RequirePermission } from "./features/auth/RequirePermission";
import { DeviceLinkRedirect } from "./features/devices/openDevice";
import { DevicesPage } from "./features/devices/DevicesPage";
import { InvitePage } from "./features/invite/InvitePage";
import { UserLinkRedirect } from "./features/users/openUser";
import { UsersPage } from "./features/users/UsersPage";

export function App() {
  const { t } = useTranslation();
  return (
    <>
      <NavigationBridge />
      <Routes>
        <Route
          element={
            <RequireAuth>
              <AppLayout />
            </RequireAuth>
          }
        >
          <Route
            index={true}
            element={<Navigate to="/devices" replace={true} />}
          />
          <Route path="devices" element={<DevicesPage />} />
          <Route path="devices/:id" element={<DeviceLinkRedirect />} />
          <Route
            path="users"
            element={
              <RequirePermission permission="users.manage">
                <UsersPage />
              </RequirePermission>
            }
          />
          <Route
            path="users/:id"
            element={
              <RequirePermission permission="users.manage">
                <UserLinkRedirect />
              </RequirePermission>
            }
          />
          <Route
            path="server-settings"
            element={
              <RequirePermission permission="server_settings.manage">
                <PagePlaceholder title={t("nav.serverSettings")} />
              </RequirePermission>
            }
          />
          <Route path="account" element={<AccountPage />} />
        </Route>
        <Route path="login" element={<LoginPage />} />
        <Route
          path="change-password"
          element={
            <RequireAuth allowPasswordChange={true}>
              <ChangePasswordPage />
            </RequireAuth>
          }
        />
        <Route path="invite" element={<InvitePage />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </>
  );
}
