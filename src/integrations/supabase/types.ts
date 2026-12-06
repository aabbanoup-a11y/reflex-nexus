export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      agent_commands: {
        Row: {
          action: string
          command: string
          created_at: string
          description: string
          id: string
          name: string
          params: NonNullable<Json>
          path_id: string | null
          requires_approval: boolean
          status: string
          user_id: string
          version: number
        }
        ComputedFields: never
        Insert: {
          action?: string
          command: string
          created_at?: string
          description?: string
          id?: string
          name: string
          params?: NonNullable<Json>
          path_id?: string | null
          requires_approval?: boolean
          status?: string
          user_id: string
          version?: number
        }
        Update: {
          action?: string
          command?: string
          created_at?: string
          description?: string
          id?: string
          name?: string
          params?: NonNullable<Json>
          path_id?: string | null
          requires_approval?: boolean
          status?: string
          user_id?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "agent_commands_path_id_fkey"
            columns: ["path_id"]
            isOneToOne: false
            referencedRelation: "agent_paths"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_paths: {
        Row: {
          created_at: string
          description: string
          enabled: boolean
          entry_point: string
          entrypoint: string
          id: string
          name: string
          status: string
          updated_at: string
          user_id: string
          version: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string
          enabled?: boolean
          entry_point?: string
          entrypoint?: string
          id?: string
          name: string
          status?: string
          updated_at?: string
          user_id: string
          version?: number
        }
        Update: {
          created_at?: string
          description?: string
          enabled?: boolean
          entry_point?: string
          entrypoint?: string
          id?: string
          name?: string
          status?: string
          updated_at?: string
          user_id?: string
          version?: number
        }
        Relationships: []
      }
      agent_tools: {
        Row: {
          created_at: string
          id: string
          metadata: NonNullable<Json>
          name: string
          path: string
          source: string
          status: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          metadata?: NonNullable<Json>
          name: string
          path: string
          source: string
          status?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          metadata?: NonNullable<Json>
          name?: string
          path?: string
          source?: string
          status?: string
          user_id?: string
        }
        Relationships: []
      }
      agent_updates: {
        Row: {
          created_at: string
          current_version: string
          files: NonNullable<Json>
          id: string
          rollback_enabled: boolean
          rollback_of: string | null
          status: string
          strategy: string
          summary: string
          target_version: string
          user_id: string
          version: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          current_version?: string
          files?: NonNullable<Json>
          id?: string
          rollback_enabled?: boolean
          rollback_of?: string | null
          status?: string
          strategy?: string
          summary: string
          target_version?: string
          user_id: string
          version: string
        }
        Update: {
          created_at?: string
          current_version?: string
          files?: NonNullable<Json>
          id?: string
          rollback_enabled?: boolean
          rollback_of?: string | null
          status?: string
          strategy?: string
          summary?: string
          target_version?: string
          user_id?: string
          version?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_updates_rollback_of_fkey"
            columns: ["rollback_of"]
            isOneToOne: false
            referencedRelation: "agent_updates"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_workspace_actions: {
        Row: {
          action_type: string
          content: string
          created_at: string
          id: string
          status: string
          title: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          action_type: string
          content: string
          created_at?: string
          id?: string
          status?: string
          title: string
          updated_at?: string
          user_id: string
        }
        Update: {
          action_type?: string
          content?: string
          created_at?: string
          id?: string
          status?: string
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      app_settings: {
        Row: {
          description: string | null
          key: string
          updated_at: string
          updated_by: string | null
          value: string | null
        }
        ComputedFields: never
        Insert: {
          description?: string | null
          key: string
          updated_at?: string
          updated_by?: string | null
          value?: string | null
        }
        Update: {
          description?: string | null
          key?: string
          updated_at?: string
          updated_by?: string | null
          value?: string | null
        }
        Relationships: []
      }
      approvals: {
        Row: {
          created_at: string
          decided_at: string | null
          decided_by: string | null
          decision_note: string | null
          entity_id: string | null
          entity_type: string | null
          evidence: string | null
          id: string
          options: string[]
          recommendation: string | null
          required_decision: string | null
          risk_level: Database["public"]["Enums"]["risk_level"]
          signal: Database["public"]["Enums"]["signal_level"]
          status: Database["public"]["Enums"]["approval_status"]
          title: string
          updated_at: string
          what_happened: string
          why: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          entity_id?: string | null
          entity_type?: string | null
          evidence?: string | null
          id?: string
          options?: string[]
          recommendation?: string | null
          required_decision?: string | null
          risk_level?: Database["public"]["Enums"]["risk_level"]
          signal?: Database["public"]["Enums"]["signal_level"]
          status?: Database["public"]["Enums"]["approval_status"]
          title: string
          updated_at?: string
          what_happened: string
          why?: string | null
        }
        Update: {
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          entity_id?: string | null
          entity_type?: string | null
          evidence?: string | null
          id?: string
          options?: string[]
          recommendation?: string | null
          required_decision?: string | null
          risk_level?: Database["public"]["Enums"]["risk_level"]
          signal?: Database["public"]["Enums"]["signal_level"]
          status?: Database["public"]["Enums"]["approval_status"]
          title?: string
          updated_at?: string
          what_happened?: string
          why?: string | null
        }
        Relationships: []
      }
      artifacts: {
        Row: {
          created_at: string
          id: string
          kind: string
          metadata: NonNullable<Json>
          mime: string
          name: string
          preview: string | null
          status: string
          url: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          kind: string
          metadata?: NonNullable<Json>
          mime: string
          name: string
          preview?: string | null
          status?: string
          url?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          kind?: string
          metadata?: NonNullable<Json>
          mime?: string
          name?: string
          preview?: string | null
          status?: string
          url?: string | null
          user_id?: string
        }
        Relationships: []
      }
      audit_events: {
        Row: {
          action: string
          actor_id: string | null
          actor_label: string | null
          created_at: string
          details: string | null
          entity_id: string | null
          entity_type: string | null
          id: string
          risk_level: Database["public"]["Enums"]["risk_level"]
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id?: string | null
          actor_label?: string | null
          created_at?: string
          details?: string | null
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          risk_level?: Database["public"]["Enums"]["risk_level"]
        }
        Update: {
          action?: string
          actor_id?: string | null
          actor_label?: string | null
          created_at?: string
          details?: string | null
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          risk_level?: Database["public"]["Enums"]["risk_level"]
        }
        Relationships: []
      }
      change_requests: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          created_at: string
          entity_id: string | null
          entity_type: string | null
          id: string
          rationale: string | null
          requested_by: string | null
          risk_level: Database["public"]["Enums"]["risk_level"]
          rollback_plan: string | null
          scope: string | null
          stage: string
          test_evidence: string | null
          title: string
          updated_at: string
          version_label: string | null
        }
        ComputedFields: never
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          created_at?: string
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          rationale?: string | null
          requested_by?: string | null
          risk_level?: Database["public"]["Enums"]["risk_level"]
          rollback_plan?: string | null
          scope?: string | null
          stage?: string
          test_evidence?: string | null
          title: string
          updated_at?: string
          version_label?: string | null
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          created_at?: string
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          rationale?: string | null
          requested_by?: string | null
          risk_level?: Database["public"]["Enums"]["risk_level"]
          rollback_plan?: string | null
          scope?: string | null
          stage?: string
          test_evidence?: string | null
          title?: string
          updated_at?: string
          version_label?: string | null
        }
        Relationships: []
      }
      command_catalog: {
        Row: {
          action: string
          capability_status: string
          created_at: string
          description: string
          domain: string
          execution_mode: string
          handler: string
          id: string
          metadata: NonNullable<Json>
          name: string
          requires_approval: boolean
          safety_class: string
          slug: string
        }
        ComputedFields: never
        Insert: {
          action: string
          capability_status?: string
          created_at?: string
          description: string
          domain: string
          execution_mode: string
          handler: string
          id?: string
          metadata?: NonNullable<Json>
          name: string
          requires_approval?: boolean
          safety_class?: string
          slug: string
        }
        Update: {
          action?: string
          capability_status?: string
          created_at?: string
          description?: string
          domain?: string
          execution_mode?: string
          handler?: string
          id?: string
          metadata?: NonNullable<Json>
          name?: string
          requires_approval?: boolean
          safety_class?: string
          slug?: string
        }
        Relationships: []
      }
      companion_commands: {
        Row: {
          approved_at: string | null
          created_at: string
          device_id: string
          error: string | null
          finished_at: string | null
          id: string
          kind: string
          payload: NonNullable<Json>
          requires_approval: boolean
          started_at: string | null
          status: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          approved_at?: string | null
          created_at?: string
          device_id: string
          error?: string | null
          finished_at?: string | null
          id?: string
          kind: string
          payload?: NonNullable<Json>
          requires_approval?: boolean
          started_at?: string | null
          status?: string
          user_id: string
        }
        Update: {
          approved_at?: string | null
          created_at?: string
          device_id?: string
          error?: string | null
          finished_at?: string | null
          id?: string
          kind?: string
          payload?: NonNullable<Json>
          requires_approval?: boolean
          started_at?: string | null
          status?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "companion_commands_device_id_fkey"
            columns: ["device_id"]
            isOneToOne: false
            referencedRelation: "companion_devices"
            referencedColumns: ["id"]
          },
        ]
      }
      companion_devices: {
        Row: {
          created_at: string
          device_name: string
          device_public_key: string | null
          id: string
          last_seen_at: string | null
          platform: string
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          device_name: string
          device_public_key?: string | null
          id?: string
          last_seen_at?: string | null
          platform?: string
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          device_name?: string
          device_public_key?: string | null
          id?: string
          last_seen_at?: string | null
          platform?: string
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      companion_events: {
        Row: {
          command_id: string | null
          created_at: string
          device_id: string
          event_type: string
          id: string
          message: string | null
          metadata: NonNullable<Json>
          screenshot_path: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          command_id?: string | null
          created_at?: string
          device_id: string
          event_type: string
          id?: string
          message?: string | null
          metadata?: NonNullable<Json>
          screenshot_path?: string | null
          user_id: string
        }
        Update: {
          command_id?: string | null
          created_at?: string
          device_id?: string
          event_type?: string
          id?: string
          message?: string | null
          metadata?: NonNullable<Json>
          screenshot_path?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "companion_events_command_id_fkey"
            columns: ["command_id"]
            isOneToOne: false
            referencedRelation: "companion_commands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "companion_events_device_id_fkey"
            columns: ["device_id"]
            isOneToOne: false
            referencedRelation: "companion_devices"
            referencedColumns: ["id"]
          },
        ]
      }
      companion_settings: {
        Row: {
          emergency_stopped: boolean
          mode: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          emergency_stopped?: boolean
          mode?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          emergency_stopped?: boolean
          mode?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      conversation_messages: {
        Row: {
          content: string
          conversation_id: string
          created_at: string
          id: string
          model: string | null
          role: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          content: string
          conversation_id: string
          created_at?: string
          id?: string
          model?: string | null
          role: string
          user_id: string
        }
        Update: {
          content?: string
          conversation_id?: string
          created_at?: string
          id?: string
          model?: string | null
          role?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "conversation_messages_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
        ]
      }
      conversations: {
        Row: {
          created_at: string
          id: string
          title: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          title?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      daily_reports: {
        Row: {
          content: string
          created_at: string
          id: string
          report_date: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          content: string
          created_at?: string
          id?: string
          report_date?: string
          user_id: string
        }
        Update: {
          content?: string
          created_at?: string
          id?: string
          report_date?: string
          user_id?: string
        }
        Relationships: []
      }
      departments: {
        Row: {
          created_at: string
          description: string | null
          id: string
          name: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string | null
          id?: string
          name: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: string
          name?: string
          updated_at?: string
        }
        Relationships: []
      }
      employee_capabilities: {
        Row: {
          capability: string
          created_at: string
          employee_id: string
          granted_at: string
          granted_by: string | null
          id: string
          max_risk_level: Database["public"]["Enums"]["risk_level"]
          requires_approval: boolean
          scope: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          capability: string
          created_at?: string
          employee_id: string
          granted_at?: string
          granted_by?: string | null
          id?: string
          max_risk_level?: Database["public"]["Enums"]["risk_level"]
          requires_approval?: boolean
          scope?: string | null
          updated_at?: string
        }
        Update: {
          capability?: string
          created_at?: string
          employee_id?: string
          granted_at?: string
          granted_by?: string | null
          id?: string
          max_risk_level?: Database["public"]["Enums"]["risk_level"]
          requires_approval?: boolean
          scope?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "employee_capabilities_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
        ]
      }
      employee_training: {
        Row: {
          completed_at: string | null
          created_at: string
          employee_id: string
          evidence: string | null
          id: string
          outcome: string | null
          score: number | null
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          completed_at?: string | null
          created_at?: string
          employee_id: string
          evidence?: string | null
          id?: string
          outcome?: string | null
          score?: number | null
          title: string
          updated_at?: string
        }
        Update: {
          completed_at?: string | null
          created_at?: string
          employee_id?: string
          evidence?: string | null
          id?: string
          outcome?: string | null
          score?: number | null
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "employee_training_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
        ]
      }
      employees: {
        Row: {
          allowed_actions: string[]
          code: string | null
          created_at: string
          data_sensitivity: string | null
          department_id: string | null
          department_name: string | null
          dependencies: string[]
          evaluation_tests: string[]
          failure_history: string | null
          fallback_models: string[]
          id: string
          kpis: string[]
          learning_plan: string | null
          lifecycle_status: Database["public"]["Enums"]["lifecycle_status"]
          manager: string | null
          max_cost_policy: string | null
          mission: string | null
          name: string
          primary_model: string | null
          prohibited_actions: string[]
          quality_score: number | null
          review_policy: string | null
          reviewer: string | null
          risk_level: Database["public"]["Enums"]["risk_level"]
          role_description: string | null
          safe_failure_state: string | null
          skills: string[]
          sop_refs: string[]
          task_class: string | null
          tool_permissions: string[]
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          allowed_actions?: string[]
          code?: string | null
          created_at?: string
          data_sensitivity?: string | null
          department_id?: string | null
          department_name?: string | null
          dependencies?: string[]
          evaluation_tests?: string[]
          failure_history?: string | null
          fallback_models?: string[]
          id?: string
          kpis?: string[]
          learning_plan?: string | null
          lifecycle_status?: Database["public"]["Enums"]["lifecycle_status"]
          manager?: string | null
          max_cost_policy?: string | null
          mission?: string | null
          name: string
          primary_model?: string | null
          prohibited_actions?: string[]
          quality_score?: number | null
          review_policy?: string | null
          reviewer?: string | null
          risk_level?: Database["public"]["Enums"]["risk_level"]
          role_description?: string | null
          safe_failure_state?: string | null
          skills?: string[]
          sop_refs?: string[]
          task_class?: string | null
          tool_permissions?: string[]
          updated_at?: string
          version?: number
        }
        Update: {
          allowed_actions?: string[]
          code?: string | null
          created_at?: string
          data_sensitivity?: string | null
          department_id?: string | null
          department_name?: string | null
          dependencies?: string[]
          evaluation_tests?: string[]
          failure_history?: string | null
          fallback_models?: string[]
          id?: string
          kpis?: string[]
          learning_plan?: string | null
          lifecycle_status?: Database["public"]["Enums"]["lifecycle_status"]
          manager?: string | null
          max_cost_policy?: string | null
          mission?: string | null
          name?: string
          primary_model?: string | null
          prohibited_actions?: string[]
          quality_score?: number | null
          review_policy?: string | null
          reviewer?: string | null
          risk_level?: Database["public"]["Enums"]["risk_level"]
          role_description?: string | null
          safe_failure_state?: string | null
          skills?: string[]
          sop_refs?: string[]
          task_class?: string | null
          tool_permissions?: string[]
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "employees_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
        ]
      }
      experiments: {
        Row: {
          created_at: string
          created_by: string | null
          decision: string | null
          ended_at: string | null
          entity_id: string | null
          entity_type: string | null
          hypothesis: string
          id: string
          result: string | null
          result_confidence: Database["public"]["Enums"]["data_confidence"]
          risk_level: Database["public"]["Enums"]["risk_level"]
          rollback_plan: string | null
          started_at: string | null
          status: string
          success_metric: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          decision?: string | null
          ended_at?: string | null
          entity_id?: string | null
          entity_type?: string | null
          hypothesis: string
          id?: string
          result?: string | null
          result_confidence?: Database["public"]["Enums"]["data_confidence"]
          risk_level?: Database["public"]["Enums"]["risk_level"]
          rollback_plan?: string | null
          started_at?: string | null
          status?: string
          success_metric: string
          title: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          decision?: string | null
          ended_at?: string | null
          entity_id?: string | null
          entity_type?: string | null
          hypothesis?: string
          id?: string
          result?: string | null
          result_confidence?: Database["public"]["Enums"]["data_confidence"]
          risk_level?: Database["public"]["Enums"]["risk_level"]
          rollback_plan?: string | null
          started_at?: string | null
          status?: string
          success_metric?: string
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      goals: {
        Row: {
          acceptance_criteria: string | null
          created_at: string
          description: string | null
          due_date: string | null
          id: string
          owner_id: string | null
          priority: number
          status: Database["public"]["Enums"]["work_status"]
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          acceptance_criteria?: string | null
          created_at?: string
          description?: string | null
          due_date?: string | null
          id?: string
          owner_id?: string | null
          priority?: number
          status?: Database["public"]["Enums"]["work_status"]
          title: string
          updated_at?: string
        }
        Update: {
          acceptance_criteria?: string | null
          created_at?: string
          description?: string | null
          due_date?: string | null
          id?: string
          owner_id?: string | null
          priority?: number
          status?: Database["public"]["Enums"]["work_status"]
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      incidents: {
        Row: {
          containment: string | null
          corrective_action: string | null
          created_at: string
          description: string | null
          detected_at: string
          entity_id: string | null
          entity_type: string | null
          id: string
          impact: string | null
          reported_by: string | null
          resolved_at: string | null
          root_cause: string | null
          severity: Database["public"]["Enums"]["risk_level"]
          status: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          containment?: string | null
          corrective_action?: string | null
          created_at?: string
          description?: string | null
          detected_at?: string
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          impact?: string | null
          reported_by?: string | null
          resolved_at?: string | null
          root_cause?: string | null
          severity?: Database["public"]["Enums"]["risk_level"]
          status?: string
          title: string
          updated_at?: string
        }
        Update: {
          containment?: string | null
          corrective_action?: string | null
          created_at?: string
          description?: string | null
          detected_at?: string
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          impact?: string | null
          reported_by?: string | null
          resolved_at?: string | null
          root_cause?: string | null
          severity?: Database["public"]["Enums"]["risk_level"]
          status?: string
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      integration_registry: {
        Row: {
          command: NonNullable<Json>
          discovered_at: string
          id: string
          kind: string
          name: string
          source: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          command?: NonNullable<Json>
          discovered_at?: string
          id?: string
          kind: string
          name: string
          source: string
          user_id?: string | null
        }
        Update: {
          command?: NonNullable<Json>
          discovered_at?: string
          id?: string
          kind?: string
          name?: string
          source?: string
          user_id?: string | null
        }
        Relationships: []
      }
      integrations: {
        Row: {
          created_at: string
          data_sensitivity: string | null
          id: string
          last_check_at: string | null
          last_error: string | null
          name: string
          notes: string | null
          provider_id: string | null
          risk_level: Database["public"]["Enums"]["risk_level"]
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          data_sensitivity?: string | null
          id?: string
          last_check_at?: string | null
          last_error?: string | null
          name: string
          notes?: string | null
          provider_id?: string | null
          risk_level?: Database["public"]["Enums"]["risk_level"]
          status?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          data_sensitivity?: string | null
          id?: string
          last_check_at?: string | null
          last_error?: string | null
          name?: string
          notes?: string | null
          provider_id?: string | null
          risk_level?: Database["public"]["Enums"]["risk_level"]
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "integrations_provider_id_fkey"
            columns: ["provider_id"]
            isOneToOne: false
            referencedRelation: "providers"
            referencedColumns: ["id"]
          },
        ]
      }
      knowledge_docs: {
        Row: {
          body: string | null
          confidence: Database["public"]["Enums"]["data_confidence"]
          created_at: string
          created_by: string | null
          id: string
          kind: string
          retrieved_at: string | null
          review_status: string
          risk_level: Database["public"]["Enums"]["risk_level"]
          source_label: string | null
          source_url: string | null
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          body?: string | null
          confidence?: Database["public"]["Enums"]["data_confidence"]
          created_at?: string
          created_by?: string | null
          id?: string
          kind?: string
          retrieved_at?: string | null
          review_status?: string
          risk_level?: Database["public"]["Enums"]["risk_level"]
          source_label?: string | null
          source_url?: string | null
          title: string
          updated_at?: string
        }
        Update: {
          body?: string | null
          confidence?: Database["public"]["Enums"]["data_confidence"]
          created_at?: string
          created_by?: string | null
          id?: string
          kind?: string
          retrieved_at?: string | null
          review_status?: string
          risk_level?: Database["public"]["Enums"]["risk_level"]
          source_label?: string | null
          source_url?: string | null
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      memory_branches: {
        Row: {
          conversation_id: string | null
          created_at: string
          id: string
          name: string
          root_context: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          conversation_id?: string | null
          created_at?: string
          id?: string
          name?: string
          root_context?: string
          user_id: string
        }
        Update: {
          conversation_id?: string | null
          created_at?: string
          id?: string
          name?: string
          root_context?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "memory_branches_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
        ]
      }
      memory_entries: {
        Row: {
          category: string
          context: string | null
          created_at: string
          created_by: string | null
          decision: string | null
          entity_id: string | null
          entity_type: string | null
          id: string
          lesson: string | null
          risk_level: Database["public"]["Enums"]["risk_level"]
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          category?: string
          context?: string | null
          created_at?: string
          created_by?: string | null
          decision?: string | null
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          lesson?: string | null
          risk_level?: Database["public"]["Enums"]["risk_level"]
          title: string
          updated_at?: string
        }
        Update: {
          category?: string
          context?: string | null
          created_at?: string
          created_by?: string | null
          decision?: string | null
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          lesson?: string | null
          risk_level?: Database["public"]["Enums"]["risk_level"]
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      messages: {
        Row: {
          content: string
          conversation_id: string
          created_at: string
          id: string
          role: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          content: string
          conversation_id: string
          created_at?: string
          id?: string
          role: string
          user_id: string
        }
        Update: {
          content?: string
          conversation_id?: string
          created_at?: string
          id?: string
          role?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "messages_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
        ]
      }
      models: {
        Row: {
          context_window: number | null
          cost_confidence: Database["public"]["Enums"]["data_confidence"]
          cost_note: string | null
          created_at: string
          id: string
          name: string
          provider_id: string | null
          status: string
          task_class: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          context_window?: number | null
          cost_confidence?: Database["public"]["Enums"]["data_confidence"]
          cost_note?: string | null
          created_at?: string
          id?: string
          name: string
          provider_id?: string | null
          status?: string
          task_class?: string | null
          updated_at?: string
        }
        Update: {
          context_window?: number | null
          cost_confidence?: Database["public"]["Enums"]["data_confidence"]
          cost_note?: string | null
          created_at?: string
          id?: string
          name?: string
          provider_id?: string | null
          status?: string
          task_class?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "models_provider_id_fkey"
            columns: ["provider_id"]
            isOneToOne: false
            referencedRelation: "providers"
            referencedColumns: ["id"]
          },
        ]
      }
      network_messages: {
        Row: {
          content: string
          created_at: string
          id: string
          is_error: boolean
          tools: NonNullable<Json>
          user_id: string
          who: string
        }
        ComputedFields: never
        Insert: {
          content: string
          created_at?: string
          id?: string
          is_error?: boolean
          tools?: NonNullable<Json>
          user_id: string
          who: string
        }
        Update: {
          content?: string
          created_at?: string
          id?: string
          is_error?: boolean
          tools?: NonNullable<Json>
          user_id?: string
          who?: string
        }
        Relationships: []
      }
      notifications: {
        Row: {
          body: string | null
          created_at: string
          entity_id: string | null
          entity_type: string | null
          id: string
          kind: string
          read_at: string | null
          risk_level: Database["public"]["Enums"]["risk_level"]
          title: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          body?: string | null
          created_at?: string
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          kind: string
          read_at?: string | null
          risk_level?: Database["public"]["Enums"]["risk_level"]
          title: string
          updated_at?: string
          user_id: string
        }
        Update: {
          body?: string | null
          created_at?: string
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          kind?: string
          read_at?: string | null
          risk_level?: Database["public"]["Enums"]["risk_level"]
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      orders: {
        Row: {
          created_at: string
          id: string
          message: string
          name: string
          phone: string
          source: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          message: string
          name: string
          phone: string
          source?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          message?: string
          name?: string
          phone?: string
          source?: string
          user_id?: string
        }
        Relationships: []
      }
      path_catalog: {
        Row: {
          capability_status: string
          created_at: string
          description: string
          domain: string
          entrypoint: string
          execution_mode: string
          id: string
          metadata: NonNullable<Json>
          name: string
          slug: string
          step_count: number
        }
        ComputedFields: never
        Insert: {
          capability_status?: string
          created_at?: string
          description: string
          domain: string
          entrypoint: string
          execution_mode: string
          id?: string
          metadata?: NonNullable<Json>
          name: string
          slug: string
          step_count?: number
        }
        Update: {
          capability_status?: string
          created_at?: string
          description?: string
          domain?: string
          entrypoint?: string
          execution_mode?: string
          id?: string
          metadata?: NonNullable<Json>
          name?: string
          slug?: string
          step_count?: number
        }
        Relationships: []
      }
      permissions: {
        Row: {
          code: string
          created_at: string
          description: string | null
          id: string
          risk_level: Database["public"]["Enums"]["risk_level"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          code: string
          created_at?: string
          description?: string | null
          id?: string
          risk_level?: Database["public"]["Enums"]["risk_level"]
          updated_at?: string
        }
        Update: {
          code?: string
          created_at?: string
          description?: string | null
          id?: string
          risk_level?: Database["public"]["Enums"]["risk_level"]
          updated_at?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          created_at: string
          display_name: string | null
          email: string | null
          id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          display_name?: string | null
          email?: string | null
          id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          display_name?: string | null
          email?: string | null
          id?: string
          updated_at?: string
        }
        Relationships: []
      }
      providers: {
        Row: {
          created_at: string
          id: string
          kind: string | null
          name: string
          notes: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          kind?: string | null
          name: string
          notes?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          kind?: string | null
          name?: string
          notes?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      risks: {
        Row: {
          controls: string | null
          created_at: string
          description: string | null
          id: string
          level: Database["public"]["Enums"]["risk_level"]
          owner_note: string | null
          status: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          controls?: string | null
          created_at?: string
          description?: string | null
          id?: string
          level?: Database["public"]["Enums"]["risk_level"]
          owner_note?: string | null
          status?: string
          title: string
          updated_at?: string
        }
        Update: {
          controls?: string | null
          created_at?: string
          description?: string | null
          id?: string
          level?: Database["public"]["Enums"]["risk_level"]
          owner_note?: string | null
          status?: string
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      role_permissions: {
        Row: {
          created_at: string
          id: string
          permission_id: string
          role: Database["public"]["Enums"]["app_role"]
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          permission_id: string
          role: Database["public"]["Enums"]["app_role"]
        }
        Update: {
          created_at?: string
          id?: string
          permission_id?: string
          role?: Database["public"]["Enums"]["app_role"]
        }
        Relationships: [
          {
            foreignKeyName: "role_permissions_permission_id_fkey"
            columns: ["permission_id"]
            isOneToOne: false
            referencedRelation: "permissions"
            referencedColumns: ["id"]
          },
        ]
      }
      scheduled_jobs: {
        Row: {
          command: string
          created_at: string
          cron: string
          enabled: boolean
          id: string
          instruction: string
          last_result: string | null
          last_run_at: string | null
          last_status: string | null
          name: string
          next_run_at: string
          status: string
          timezone: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          command: string
          created_at?: string
          cron?: string
          enabled?: boolean
          id?: string
          instruction?: string
          last_result?: string | null
          last_run_at?: string | null
          last_status?: string | null
          name: string
          next_run_at?: string
          status?: string
          timezone?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          command?: string
          created_at?: string
          cron?: string
          enabled?: boolean
          id?: string
          instruction?: string
          last_result?: string | null
          last_run_at?: string | null
          last_status?: string | null
          name?: string
          next_run_at?: string
          status?: string
          timezone?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      service_proposals: {
        Row: {
          created_at: string
          expected_value: string | null
          id: string
          proposed_by: string | null
          rationale: string | null
          risk_level: Database["public"]["Enums"]["risk_level"]
          service_id: string | null
          status: Database["public"]["Enums"]["approval_status"]
          title: string
          updated_at: string
          value_confidence: Database["public"]["Enums"]["data_confidence"]
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          expected_value?: string | null
          id?: string
          proposed_by?: string | null
          rationale?: string | null
          risk_level?: Database["public"]["Enums"]["risk_level"]
          service_id?: string | null
          status?: Database["public"]["Enums"]["approval_status"]
          title: string
          updated_at?: string
          value_confidence?: Database["public"]["Enums"]["data_confidence"]
        }
        Update: {
          created_at?: string
          expected_value?: string | null
          id?: string
          proposed_by?: string | null
          rationale?: string | null
          risk_level?: Database["public"]["Enums"]["risk_level"]
          service_id?: string | null
          status?: Database["public"]["Enums"]["approval_status"]
          title?: string
          updated_at?: string
          value_confidence?: Database["public"]["Enums"]["data_confidence"]
        }
        Relationships: [
          {
            foreignKeyName: "service_proposals_service_id_fkey"
            columns: ["service_id"]
            isOneToOne: false
            referencedRelation: "services"
            referencedColumns: ["id"]
          },
        ]
      }
      services: {
        Row: {
          ai_tool_cost: number | null
          cost_confidence: Database["public"]["Enums"]["data_confidence"]
          created_at: string
          created_by: string | null
          customer_demand: string | null
          delivery_effort: string | null
          dependencies: string[]
          description: string | null
          estimated_margin: number | null
          id: string
          margin_confidence: Database["public"]["Enums"]["data_confidence"]
          name: string
          pricing: number | null
          pricing_confidence: Database["public"]["Enums"]["data_confidence"]
          required_capabilities: string[]
          required_employees: string[]
          required_tools: string[]
          risk_level: Database["public"]["Enums"]["risk_level"]
          risks: string | null
          rollback_plan: string | null
          status: Database["public"]["Enums"]["service_status"]
          target_customer: string | null
          tests: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          ai_tool_cost?: number | null
          cost_confidence?: Database["public"]["Enums"]["data_confidence"]
          created_at?: string
          created_by?: string | null
          customer_demand?: string | null
          delivery_effort?: string | null
          dependencies?: string[]
          description?: string | null
          estimated_margin?: number | null
          id?: string
          margin_confidence?: Database["public"]["Enums"]["data_confidence"]
          name: string
          pricing?: number | null
          pricing_confidence?: Database["public"]["Enums"]["data_confidence"]
          required_capabilities?: string[]
          required_employees?: string[]
          required_tools?: string[]
          risk_level?: Database["public"]["Enums"]["risk_level"]
          risks?: string | null
          rollback_plan?: string | null
          status?: Database["public"]["Enums"]["service_status"]
          target_customer?: string | null
          tests?: string | null
          updated_at?: string
        }
        Update: {
          ai_tool_cost?: number | null
          cost_confidence?: Database["public"]["Enums"]["data_confidence"]
          created_at?: string
          created_by?: string | null
          customer_demand?: string | null
          delivery_effort?: string | null
          dependencies?: string[]
          description?: string | null
          estimated_margin?: number | null
          id?: string
          margin_confidence?: Database["public"]["Enums"]["data_confidence"]
          name?: string
          pricing?: number | null
          pricing_confidence?: Database["public"]["Enums"]["data_confidence"]
          required_capabilities?: string[]
          required_employees?: string[]
          required_tools?: string[]
          risk_level?: Database["public"]["Enums"]["risk_level"]
          risks?: string | null
          rollback_plan?: string | null
          status?: Database["public"]["Enums"]["service_status"]
          target_customer?: string | null
          tests?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      skill_catalog: {
        Row: {
          capability_status: string
          command_count: number
          created_at: string
          description: string
          domain: string
          execution_mode: string
          id: string
          metadata: NonNullable<Json>
          name: string
          slug: string
        }
        ComputedFields: never
        Insert: {
          capability_status?: string
          command_count?: number
          created_at?: string
          description: string
          domain: string
          execution_mode: string
          id?: string
          metadata?: NonNullable<Json>
          name: string
          slug: string
        }
        Update: {
          capability_status?: string
          command_count?: number
          created_at?: string
          description?: string
          domain?: string
          execution_mode?: string
          id?: string
          metadata?: NonNullable<Json>
          name?: string
          slug?: string
        }
        Relationships: []
      }
      task_dependencies: {
        Row: {
          created_at: string
          depends_on_task_id: string
          id: string
          task_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          depends_on_task_id: string
          id?: string
          task_id: string
        }
        Update: {
          created_at?: string
          depends_on_task_id?: string
          id?: string
          task_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "task_dependencies_depends_on_task_id_fkey"
            columns: ["depends_on_task_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "task_dependencies_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      tasks: {
        Row: {
          acceptance_criteria: string | null
          created_at: string
          description: string | null
          due_date: string | null
          employee_id: string | null
          evidence: string | null
          goal_id: string | null
          id: string
          owner_id: string | null
          priority: number
          result: string | null
          reviewer_id: string | null
          risk_level: Database["public"]["Enums"]["risk_level"]
          service_id: string | null
          stage: Database["public"]["Enums"]["workflow_stage"]
          status: Database["public"]["Enums"]["work_status"]
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          acceptance_criteria?: string | null
          created_at?: string
          description?: string | null
          due_date?: string | null
          employee_id?: string | null
          evidence?: string | null
          goal_id?: string | null
          id?: string
          owner_id?: string | null
          priority?: number
          result?: string | null
          reviewer_id?: string | null
          risk_level?: Database["public"]["Enums"]["risk_level"]
          service_id?: string | null
          stage?: Database["public"]["Enums"]["workflow_stage"]
          status?: Database["public"]["Enums"]["work_status"]
          title: string
          updated_at?: string
        }
        Update: {
          acceptance_criteria?: string | null
          created_at?: string
          description?: string | null
          due_date?: string | null
          employee_id?: string | null
          evidence?: string | null
          goal_id?: string | null
          id?: string
          owner_id?: string | null
          priority?: number
          result?: string | null
          reviewer_id?: string | null
          risk_level?: Database["public"]["Enums"]["risk_level"]
          service_id?: string | null
          stage?: Database["public"]["Enums"]["workflow_stage"]
          status?: Database["public"]["Enums"]["work_status"]
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tasks_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_goal_id_fkey"
            columns: ["goal_id"]
            isOneToOne: false
            referencedRelation: "goals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_service_id_fkey"
            columns: ["service_id"]
            isOneToOne: false
            referencedRelation: "services"
            referencedColumns: ["id"]
          },
        ]
      }
      teams: {
        Row: {
          created_at: string
          department_id: string | null
          description: string | null
          id: string
          lead_employee_id: string | null
          name: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          department_id?: string | null
          description?: string | null
          id?: string
          lead_employee_id?: string | null
          name: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          department_id?: string | null
          description?: string | null
          id?: string
          lead_employee_id?: string | null
          name?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "teams_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "teams_lead_employee_id_fkey"
            columns: ["lead_employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
        ]
      }
      telegram_accounts: {
        Row: {
          created_at: string
          first_name: string | null
          id: string
          is_active: boolean
          linked_at: string | null
          supabase_user_id: string | null
          telegram_chat_id: number
          telegram_user_id: number
          updated_at: string
          username: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          first_name?: string | null
          id?: string
          is_active?: boolean
          linked_at?: string | null
          supabase_user_id?: string | null
          telegram_chat_id: number
          telegram_user_id: number
          updated_at?: string
          username?: string | null
        }
        Update: {
          created_at?: string
          first_name?: string | null
          id?: string
          is_active?: boolean
          linked_at?: string | null
          supabase_user_id?: string | null
          telegram_chat_id?: number
          telegram_user_id?: number
          updated_at?: string
          username?: string | null
        }
        Relationships: []
      }
      telegram_link_codes: {
        Row: {
          code: string
          created_at: string
          expires_at: string
          used_at: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          code: string
          created_at?: string
          expires_at: string
          used_at?: string | null
          user_id: string
        }
        Update: {
          code?: string
          created_at?: string
          expires_at?: string
          used_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      telegram_messages: {
        Row: {
          content: string
          created_at: string
          id: string
          model: string | null
          role: string
          telegram_chat_id: number
          telegram_message_id: number | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          content: string
          created_at?: string
          id?: string
          model?: string | null
          role: string
          telegram_chat_id: number
          telegram_message_id?: number | null
          user_id?: string | null
        }
        Update: {
          content?: string
          created_at?: string
          id?: string
          model?: string | null
          role?: string
          telegram_chat_id?: number
          telegram_message_id?: number | null
          user_id?: string | null
        }
        Relationships: []
      }
      tools: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          category: string | null
          created_at: string
          data_sensitivity: string | null
          description: string | null
          id: string
          name: string
          notes: string | null
          provider_id: string | null
          requires_approval: boolean
          risk_level: Database["public"]["Enums"]["risk_level"]
          sandbox_tested: boolean
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          category?: string | null
          created_at?: string
          data_sensitivity?: string | null
          description?: string | null
          id?: string
          name: string
          notes?: string | null
          provider_id?: string | null
          requires_approval?: boolean
          risk_level?: Database["public"]["Enums"]["risk_level"]
          sandbox_tested?: boolean
          status?: string
          updated_at?: string
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          category?: string | null
          created_at?: string
          data_sensitivity?: string | null
          description?: string | null
          id?: string
          name?: string
          notes?: string | null
          provider_id?: string | null
          requires_approval?: boolean
          risk_level?: Database["public"]["Enums"]["risk_level"]
          sandbox_tested?: boolean
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tools_provider_id_fkey"
            columns: ["provider_id"]
            isOneToOne: false
            referencedRelation: "providers"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      webauthn_challenges: {
        Row: {
          challenge: string
          consumed_at: string | null
          created_at: string
          expires_at: string
          id: string
          purpose: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          challenge: string
          consumed_at?: string | null
          created_at?: string
          expires_at: string
          id?: string
          purpose: string
          user_id?: string | null
        }
        Update: {
          challenge?: string
          consumed_at?: string | null
          created_at?: string
          expires_at?: string
          id?: string
          purpose?: string
          user_id?: string | null
        }
        Relationships: []
      }
      webauthn_credentials: {
        Row: {
          counter: number
          created_at: string
          credential_id: string
          device_label: string | null
          id: string
          last_used_at: string | null
          public_key: string
          transports: string[]
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          counter?: number
          created_at?: string
          credential_id: string
          device_label?: string | null
          id?: string
          last_used_at?: string | null
          public_key: string
          transports?: string[]
          updated_at?: string
          user_id: string
        }
        Update: {
          counter?: number
          created_at?: string
          credential_id?: string
          device_label?: string | null
          id?: string
          last_used_at?: string | null
          public_key?: string
          transports?: string[]
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      approve_tool: { Args: { _tool_id: string }; Returns: undefined }
      can_review: { Args: { _user_id: string }; Returns: boolean }
      can_write: { Args: { _user_id: string }; Returns: boolean }
      decide_approval: {
        Args: {
          _approval_id: string
          _decision_note?: string
          _status: Database["public"]["Enums"]["approval_status"]
        }
        Returns: undefined
      }
      grant_employee_capability: {
        Args: {
          _capability: string
          _employee_id: string
          _max_risk_level: Database["public"]["Enums"]["risk_level"]
          _requires_approval: boolean
          _scope: string
        }
        Returns: undefined
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      mark_tool_sandbox_tested: {
        Args: { _tool_id: string }
        Returns: undefined
      }
      revoke_employee_capability: {
        Args: { _capability_id: string }
        Returns: undefined
      }
      save_change_evidence: {
        Args: { _change_id: string; _test_evidence: string }
        Returns: undefined
      }
      set_user_role: {
        Args: {
          _enabled: boolean
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: undefined
      }
      transfer_owner: { Args: { _new_owner_id: string }; Returns: undefined }
      transition_change: {
        Args: {
          _change_id: string
          _expected_stage: string
          _next_stage: string
          _test_evidence?: string
        }
        Returns: undefined
      }
      transition_employee: {
        Args: {
          _employee_id: string
          _expected_status: Database["public"]["Enums"]["lifecycle_status"]
          _next_status: Database["public"]["Enums"]["lifecycle_status"]
        }
        Returns: undefined
      }
      update_system_setting: {
        Args: { _key: string; _value: string }
        Returns: undefined
      }
    }
    Enums: {
      app_role: "owner" | "manager" | "reviewer" | "viewer"
      approval_status:
        | "PENDING"
        | "APPROVED"
        | "REJECTED"
        | "CHANGES_REQUESTED"
        | "DEFERRED"
      data_confidence: "MEASURED" | "ESTIMATED" | "ASSUMED" | "UNKNOWN"
      lifecycle_status:
        | "PROPOSED"
        | "EVALUATING"
        | "SANDBOX"
        | "APPROVED"
        | "ACTIVE"
        | "PAUSED"
        | "RETIRED"
      risk_level: "R0" | "R1" | "R2" | "R3"
      service_status:
        | "IDEA"
        | "DEMAND_VALIDATION"
        | "FEASIBILITY"
        | "RISK_REVIEW"
        | "PROTOTYPE"
        | "TEST"
        | "PRICING"
        | "OWNER_APPROVAL"
        | "PUBLISHED"
        | "MONITORED"
        | "IMPROVE"
        | "RETIRED"
      signal_level: "RED" | "YELLOW" | "GREEN"
      work_status:
        | "TODO"
        | "IN_PROGRESS"
        | "BLOCKED"
        | "REVIEW"
        | "DONE"
        | "CANCELLED"
      workflow_stage:
        | "INTAKE"
        | "CLARIFY"
        | "PLAN"
        | "RESEARCH"
        | "RISK_SCAN"
        | "EXECUTE"
        | "REVIEW"
        | "TEST"
        | "APPROVAL"
        | "DELIVER"
        | "MONITOR"
        | "LEARN"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["owner", "manager", "reviewer", "viewer"],
      approval_status: [
        "PENDING",
        "APPROVED",
        "REJECTED",
        "CHANGES_REQUESTED",
        "DEFERRED",
      ],
      data_confidence: ["MEASURED", "ESTIMATED", "ASSUMED", "UNKNOWN"],
      lifecycle_status: [
        "PROPOSED",
        "EVALUATING",
        "SANDBOX",
        "APPROVED",
        "ACTIVE",
        "PAUSED",
        "RETIRED",
      ],
      risk_level: ["R0", "R1", "R2", "R3"],
      service_status: [
        "IDEA",
        "DEMAND_VALIDATION",
        "FEASIBILITY",
        "RISK_REVIEW",
        "PROTOTYPE",
        "TEST",
        "PRICING",
        "OWNER_APPROVAL",
        "PUBLISHED",
        "MONITORED",
        "IMPROVE",
        "RETIRED",
      ],
      signal_level: ["RED", "YELLOW", "GREEN"],
      work_status: [
        "TODO",
        "IN_PROGRESS",
        "BLOCKED",
        "REVIEW",
        "DONE",
        "CANCELLED",
      ],
      workflow_stage: [
        "INTAKE",
        "CLARIFY",
        "PLAN",
        "RESEARCH",
        "RISK_SCAN",
        "EXECUTE",
        "REVIEW",
        "TEST",
        "APPROVAL",
        "DELIVER",
        "MONITOR",
        "LEARN",
      ],
    },
  },
} as const
