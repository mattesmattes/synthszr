'use client'

import { Bell, CheckCircle, Loader2, Mail, XCircle } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import type { GmailStatus } from './types'

interface ConnectionsTabProps {
  loading: boolean
  gmailStatus: GmailStatus | null
  onConnectGmail: () => void
}

export function ConnectionsTab({ loading, gmailStatus, onConnectGmail }: ConnectionsTabProps) {
  return (
    <div className="space-y-6">
      {/* Gmail Connection */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Mail className="h-5 w-5" />
            Gmail-Verbindung
          </CardTitle>
          <CardDescription>
            Status der Gmail API Verbindung (erwartetes Postfach: {gmailStatus?.expectedEmail ?? 'synthszrinbox@gmail.com'})
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex items-center justify-between">
            <div>
              {loading ? (
                <div className="flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span className="text-sm text-muted-foreground">Prüfe Verbindung...</span>
                </div>
              ) : gmailStatus?.connected ? (
                <>
                  <div className="flex items-center gap-2">
                    <CheckCircle className="h-4 w-4 text-green-600" />
                    <p className="text-sm font-medium text-green-600">Verbunden</p>
                  </div>
                  <p className="text-sm text-muted-foreground">{gmailStatus.email}</p>
                  {gmailStatus.messagesTotal && (
                    <p className="text-xs text-muted-foreground">
                      {gmailStatus.messagesTotal.toLocaleString()} E-Mails im Postfach
                    </p>
                  )}
                </>
              ) : gmailStatus?.error ? (
                <>
                  <div className="flex items-center gap-2">
                    <XCircle className="h-4 w-4 text-orange-500" />
                    <p className="text-sm font-medium text-orange-600">
                      {gmailStatus.error.includes('Falsches Konto') ? 'Falsches Konto verbunden' : 'Token abgelaufen'}
                    </p>
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {gmailStatus.email && `${gmailStatus.email} — `}
                    {gmailStatus.error.includes('Falsches Konto')
                      ? gmailStatus.error
                      : 'Bitte neu verbinden um fortzufahren'}
                  </p>
                  {!gmailStatus.error.includes('Falsches Konto') && (
                    <p className="text-xs text-orange-600 mt-1">
                      Hinweis: Bei Google Cloud Apps im &quot;Testing&quot;-Modus läuft der Token nach 7 Tagen ab.
                    </p>
                  )}
                </>
              ) : (
                <>
                  <div className="flex items-center gap-2">
                    <XCircle className="h-4 w-4 text-muted-foreground" />
                    <p className="text-sm font-medium">Nicht verbunden</p>
                  </div>
                  <p className="text-sm text-muted-foreground">
                    Verbinde {gmailStatus?.expectedEmail ?? 'synthszrinbox@gmail.com'}, um Newsletter automatisch zu sammeln
                  </p>
                </>
              )}
            </div>
            <Button
              variant={gmailStatus?.connected ? 'outline' : 'default'}
              onClick={onConnectGmail}
            >
              {gmailStatus?.connected ? 'Neu verbinden' : 'Verbinden'}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Notifications */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Bell className="h-5 w-5" />
            Benachrichtigungen
          </CardTitle>
          <CardDescription>
            E-Mail-Benachrichtigungen für neue Digests
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <Label>E-Mail-Benachrichtigungen</Label>
              <p className="text-sm text-muted-foreground">
                Erhalte eine E-Mail wenn ein neuer Digest erstellt wurde
              </p>
            </div>
            <Switch />
          </div>
          <div className="space-y-2">
            <Label htmlFor="notification-email">Benachrichtigungs-E-Mail</Label>
            <Input
              id="notification-email"
              type="email"
              placeholder="deine@email.de"
            />
          </div>
          <Button>Einstellungen speichern</Button>
        </CardContent>
      </Card>
    </div>
  )
}
